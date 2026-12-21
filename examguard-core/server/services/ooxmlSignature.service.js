/**
 * ECMA-376 Part 2 (OPC) & Microsoft Office Open XML Digital Signature Service
 *
 * Supports sequential multi-level signing inside a single .xlsx package:
 *   - Signature 1: _xmlsignatures/sig1.xml (Proctor 1)
 *   - Signature 2: _xmlsignatures/sig2.xml (Proctor 2)
 *   - Signature 3: _xmlsignatures/sig3.xml (Exam Office)
 *
 * Key compatibility rules for Microsoft Excel:
 *   1. Exclude [Content_Types].xml and all _xmlsignatures/* parts from the signed Manifest.
 *   2. For .rels parts, apply OPC RelationshipTransform + Inclusive C14N, explicitly excluding
 *      the digital-signature/origin relationship in _rels/.rels so adding sig2/sig3 does NOT
 *      invalidate sig1.
 *   3. Embed PackageObject (Manifest + SignatureTime) and OfficeObject (SignatureInfoV1).
 *   4. Sign canonicalized <SignedInfo> with RSA-SHA256 via SigningProvider (works identically
 *      for Phase 1 Test Certs and Phase 2 Remote Signing / USB Token).
 */
const crypto = require('crypto');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const { C14nCanonicalization } = require('xml-crypto');
const { getSigningProvider } = require('./signingProvider.service');

const XMLDSIG_NS = 'http://www.w3.org/2000/09/xmldsig#';
const OPC_RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OPC_DIGSIG_NS = 'http://schemas.openxmlformats.org/package/2006/digital-signature';
const OFFICE_DIGSIG_NS = 'http://schemas.microsoft.com/office/2006/digsig';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

const REL_TYPE_DIGSIG_ORIGIN =
  'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin';
const REL_TYPE_DIGSIG_SIGNATURE =
  'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/signature';

const CONTENT_TYPE_RELS = 'application/vnd.openxmlformats-package.relationships+xml';
const CONTENT_TYPE_DIGSIG_ORIGIN = 'application/vnd.openxmlformats-package.digital-signature-origin';
const CONTENT_TYPE_DIGSIG_XMLSIG =
  'application/vnd.openxmlformats-package.digital-signature-xmlsignature+xml';

const C14N_ALGO = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const REL_TRANSFORM_ALGO = 'http://schemas.openxmlformats.org/package/2006/RelationshipTransform';
const SHA256_ALGO = 'http://www.w3.org/2001/04/xmlenc#sha256';
const RSA_SHA256_ALGO = 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256';

function sha256Base64(data) {
  return crypto
    .createHash('sha256')
    .update(Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'))
    .digest('base64');
}

function sha256Hex(data) {
  return crypto
    .createHash('sha256')
    .update(Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'))
    .digest('hex');
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function canonicalizeXmlString(xmlStr) {
  const doc = new DOMParser().parseFromString(xmlStr, 'text/xml');
  const c14n = new C14nCanonicalization();
  return c14n.process(doc.documentElement, {});
}

function parseContentTypes(xmlStr) {
  const doc = new DOMParser().parseFromString(xmlStr, 'text/xml');
  const defaults = new Map();
  const overrides = new Map();

  const defaultNodes = doc.getElementsByTagName('Default');
  for (let i = 0; i < defaultNodes.length; i++) {
    const ext = String(defaultNodes[i].getAttribute('Extension') || '').toLowerCase();
    const ct = String(defaultNodes[i].getAttribute('ContentType') || '');
    if (ext && ct) defaults.set(ext, ct);
  }

  const overrideNodes = doc.getElementsByTagName('Override');
  for (let i = 0; i < overrideNodes.length; i++) {
    const partName = String(overrideNodes[i].getAttribute('PartName') || '');
    const ct = String(overrideNodes[i].getAttribute('ContentType') || '');
    if (partName && ct) overrides.set(partName.toLowerCase(), ct);
  }

  return { defaults, overrides };
}

function resolvePartContentType(partPath, ctMap) {
  const normalized = partPath.startsWith('/') ? partPath : `/${partPath}`;
  if (ctMap.overrides.has(normalized.toLowerCase())) {
    return ctMap.overrides.get(normalized.toLowerCase());
  }
  const dotIdx = normalized.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = normalized.slice(dotIdx + 1).toLowerCase();
    if (ctMap.defaults.has(ext)) {
      return ctMap.defaults.get(ext);
    }
  }
  return 'application/octet-stream';
}

function parseRelationships(xmlStr) {
  const doc = new DOMParser().parseFromString(xmlStr, 'text/xml');
  const nodes = doc.getElementsByTagName('Relationship');
  const rels = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    rels.push({
      Id: el.getAttribute('Id') || '',
      Type: el.getAttribute('Type') || '',
      Target: el.getAttribute('Target') || '',
      TargetMode: el.getAttribute('TargetMode') || '',
    });
  }
  return rels;
}

/**
 * ECMA-376 Part 2 §13.2.4.24 Relationship Transform + Inclusive C14N.
 */
function applyRelationshipTransformAndC14n(relsXmlStr, includedSourceIds) {
  const idSet = new Set(includedSourceIds);
  const rels = parseRelationships(relsXmlStr)
    .filter((r) => idSet.has(r.Id))
    .sort((a, b) => (a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : 0));

  const itemsXml = rels
    .map((r) => {
      const targetMode = r.TargetMode || 'Internal';
      return `<Relationship Id="${escapeXml(r.Id)}" Target="${escapeXml(r.Target)}" TargetMode="${escapeXml(targetMode)}" Type="${escapeXml(r.Type)}"></Relationship>`;
    })
    .join('');

  const transformedXml = `<Relationships xmlns="${OPC_RELS_NS}">${itemsXml}</Relationships>`;
  return canonicalizeXmlString(transformedXml);
}

function formatUtcSignatureTime(date = new Date()) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function generateSetupGuid() {
  const hex = crypto.randomBytes(16).toString('hex').toUpperCase();
  return `{${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}}`;
}

function ensureContentTypesForSignature(ctXmlStr, sigPartName) {
  const doc = new DOMParser().parseFromString(ctXmlStr, 'text/xml');
  const root = doc.documentElement;
  let hasSigsDefault = false;
  let hasSigOverride = false;

  const defaultNodes = doc.getElementsByTagName('Default');
  for (let i = 0; i < defaultNodes.length; i++) {
    if (String(defaultNodes[i].getAttribute('Extension') || '').toLowerCase() === 'sigs') {
      hasSigsDefault = true;
    }
  }

  const overrideNodes = doc.getElementsByTagName('Override');
  for (let i = 0; i < overrideNodes.length; i++) {
    if (String(overrideNodes[i].getAttribute('PartName') || '').toLowerCase() === sigPartName.toLowerCase()) {
      hasSigOverride = true;
    }
  }

  if (!hasSigsDefault) {
    const el = doc.createElementNS(CONTENT_TYPES_NS, 'Default');
    el.setAttribute('Extension', 'sigs');
    el.setAttribute('ContentType', CONTENT_TYPE_DIGSIG_ORIGIN);
    root.appendChild(el);
  }
  if (!hasSigOverride) {
    const el = doc.createElementNS(CONTENT_TYPES_NS, 'Override');
    el.setAttribute('PartName', sigPartName);
    el.setAttribute('ContentType', CONTENT_TYPE_DIGSIG_XMLSIG);
    root.appendChild(el);
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root.toString()}`;
}

function ensureRootRelsHasOrigin(rootRelsXmlStr) {
  const rels = parseRelationships(rootRelsXmlStr);
  const existing = rels.find((r) => r.Type === REL_TYPE_DIGSIG_ORIGIN);
  if (existing) {
    return rootRelsXmlStr;
  }

  // Pick a unique rId
  const usedIds = new Set(rels.map((r) => r.Id));
  let idx = rels.length + 1;
  while (usedIds.has(`rId${idx}`)) idx++;
  const newId = `rId${idx}`;

  rels.push({
    Id: newId,
    Type: REL_TYPE_DIGSIG_ORIGIN,
    Target: '_xmlsignatures/origin.sigs',
    TargetMode: '',
  });

  const body = rels
    .map((r) => {
      const tm = r.TargetMode ? ` TargetMode="${escapeXml(r.TargetMode)}"` : '';
      return `<Relationship Id="${escapeXml(r.Id)}" Type="${escapeXml(r.Type)}" Target="${escapeXml(r.Target)}"${tm}/>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${OPC_RELS_NS}">${body}</Relationships>`;
}

function updateOriginSigsRels(existingXmlStr, sigFileName) {
  const rels = existingXmlStr ? parseRelationships(existingXmlStr) : [];
  const usedIds = new Set(rels.map((r) => r.Id));
  let idx = rels.length + 1;
  while (usedIds.has(`rId${idx}`)) idx++;

  rels.push({
    Id: `rId${idx}`,
    Type: REL_TYPE_DIGSIG_SIGNATURE,
    Target: sigFileName,
    TargetMode: '',
  });

  const body = rels
    .map(
      (r) =>
        `<Relationship Id="${escapeXml(r.Id)}" Type="${escapeXml(r.Type)}" Target="${escapeXml(r.Target)}"/>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${OPC_RELS_NS}">${body}</Relationships>`;
}

/**
 * Determine next signature index (sig1.xml, sig2.xml, sig3.xml...).
 */
function getNextSignatureIndex(zip) {
  let maxIdx = 0;
  zip.forEach((relativePath) => {
    const match = relativePath.match(/^_xmlsignatures\/sig(\d+)\.xml$/i);
    if (match) {
      const n = Number(match[1]);
      if (n > maxIdx) maxIdx = n;
    }
  });
  return maxIdx + 1;
}

/**
 * Embed a new sequential OOXML digital signature into an .xlsx buffer.
 * Preserves all previous signatures (_xmlsignatures/sig1.xml, etc.) intact.
 */
async function signXlsxBuffer(
  xlsxBuffer,
  {
    signerIdentity,
    signerRoleLabel = 'Can bo coi thi',
    comment = '',
    providerType = 'TEST_CERT',
    providerOptions = {},
    signedAt = new Date(),
  }
) {
  const zip = await JSZip.loadAsync(xlsxBuffer);
  const ctFile = zip.file('[Content_Types].xml');
  if (!ctFile) {
    throw new Error('Tệp .xlsx không hợp lệ: thiếu [Content_Types].xml');
  }
  const ctXml = await ctFile.async('string');
  const ctMap = parseContentTypes(ctXml);

  // Collect all content parts to sign (excluding [Content_Types].xml and _xmlsignatures/*)
  const partPaths = [];
  zip.forEach((relativePath, fileObj) => {
    if (fileObj.dir) return;
    const norm = relativePath.replace(/^\/+/, '');
    if (norm.toLowerCase() === '[content_types].xml') return;
    if (norm.toLowerCase().startsWith('_xmlsignatures/')) return;
    partPaths.push(norm);
  });
  partPaths.sort();

  const manifestRefsXml = [];

  for (const partPath of partPaths) {
    const isRels = partPath.toLowerCase().endsWith('.rels');
    const contentType = isRels ? CONTENT_TYPE_RELS : resolvePartContentType(partPath, ctMap);
    const uri = `/${partPath}?ContentType=${contentType}`;

    if (isRels) {
      const relsXml = await zip.file(partPath).async('string');
      const rels = parseRelationships(relsXml);
      // Exclude digital-signature/origin from _rels/.rels so later signatures keep earlier signatures valid
      const includedIds = rels
        .filter((r) => !(partPath.toLowerCase() === '_rels/.rels' && r.Type === REL_TYPE_DIGSIG_ORIGIN))
        .map((r) => r.Id);

      if (includedIds.length === 0) continue;

      const transformedC14n = applyRelationshipTransformAndC14n(relsXml, includedIds);
      const digestValue = sha256Base64(transformedC14n);

      const relRefTags = includedIds
        .map((id) => `<mdssi:RelationshipReference xmlns:mdssi="${OPC_DIGSIG_NS}" SourceId="${escapeXml(id)}"/>`)
        .join('');

      manifestRefsXml.push(
        `<Reference URI="${escapeXml(uri)}">` +
          `<Transforms>` +
          `<Transform Algorithm="${REL_TRANSFORM_ALGO}">${relRefTags}</Transform>` +
          `<Transform Algorithm="${C14N_ALGO}"/>` +
          `</Transforms>` +
          `<DigestMethod Algorithm="${SHA256_ALGO}"/>` +
          `<DigestValue>${digestValue}</DigestValue>` +
          `</Reference>`
      );
    } else {
      const partBuf = await zip.file(partPath).async('nodebuffer');
      const digestValue = sha256Base64(partBuf);
      manifestRefsXml.push(
        `<Reference URI="${escapeXml(uri)}">` +
          `<DigestMethod Algorithm="${SHA256_ALGO}"/>` +
          `<DigestValue>${digestValue}</DigestValue>` +
          `</Reference>`
      );
    }
  }

  const sigTimeStr = formatUtcSignatureTime(signedAt);
  const setupId = generateSetupGuid();
  const commentText = comment || `${signerRoleLabel}: ${signerIdentity?.commonName || ''}`.trim();

  const packageObjectXml =
    `<Object xmlns="${XMLDSIG_NS}" Id="idPackageObject">` +
    `<Manifest>${manifestRefsXml.join('')}</Manifest>` +
    `<SignatureProperties>` +
    `<SignatureProperty Id="idSignatureTime" Target="#idPackageSignature">` +
    `<mdssi:SignatureTime xmlns:mdssi="${OPC_DIGSIG_NS}">` +
    `<mdssi:Format>YYYY-MM-DDThh:mm:ssTZD</mdssi:Format>` +
    `<mdssi:Value>${sigTimeStr}</mdssi:Value>` +
    `</mdssi:SignatureTime>` +
    `</SignatureProperty>` +
    `</SignatureProperties>` +
    `</Object>`;

  const officeObjectXml =
    `<Object xmlns="${XMLDSIG_NS}" Id="idOfficeObject">` +
    `<SignatureProperties>` +
    `<SignatureProperty Id="idOfficeV1Details" Target="#idPackageSignature">` +
    `<SignatureInfoV1 xmlns="${OFFICE_DIGSIG_NS}">` +
    `<SetupID>${setupId}</SetupID>` +
    `<SignatureText>${escapeXml(signerIdentity?.commonName || '')}</SignatureText>` +
    `<SignatureImage></SignatureImage>` +
    `<SignatureComments>${escapeXml(commentText)}</SignatureComments>` +
    `<WindowsVersion>10.0</WindowsVersion>` +
    `<OfficeVersion>16.0</OfficeVersion>` +
    `<ApplicationVersion>16.0</ApplicationVersion>` +
    `<Monitors>1</Monitors>` +
    `<HorizontalResolution>1920</HorizontalResolution>` +
    `<VerticalResolution>1080</VerticalResolution>` +
    `<ColorDepth>32</ColorDepth>` +
    `<SignatureProviderId>{00000000-0000-0000-0000-000000000000}</SignatureProviderId>` +
    `<SignatureProviderUrl></SignatureProviderUrl>` +
    `<SignatureProviderDetails>9</SignatureProviderDetails>` +
    `<SignatureType>1</SignatureType>` +
    `</SignatureInfoV1>` +
    `</SignatureProperty>` +
    `</SignatureProperties>` +
    `</Object>`;

  const packageObjDigest = sha256Base64(canonicalizeXmlString(packageObjectXml));
  const officeObjDigest = sha256Base64(canonicalizeXmlString(officeObjectXml));

  const signedInfoXml =
    `<SignedInfo xmlns="${XMLDSIG_NS}">` +
    `<CanonicalizationMethod Algorithm="${C14N_ALGO}"/>` +
    `<SignatureMethod Algorithm="${RSA_SHA256_ALGO}"/>` +
    `<Reference Type="http://www.w3.org/2000/09/xmldsig#Object" URI="#idPackageObject">` +
    `<DigestMethod Algorithm="${SHA256_ALGO}"/>` +
    `<DigestValue>${packageObjDigest}</DigestValue>` +
    `</Reference>` +
    `<Reference Type="http://www.w3.org/2000/09/xmldsig#Object" URI="#idOfficeObject">` +
    `<DigestMethod Algorithm="${SHA256_ALGO}"/>` +
    `<DigestValue>${officeObjDigest}</DigestValue>` +
    `</Reference>` +
    `</SignedInfo>`;

  const signedInfoC14n = canonicalizeXmlString(signedInfoXml);

  // Delegate cryptographic signing to SigningProvider (Phase 1 TestCert / Phase 2 Remote or USB Token)
  const provider = getSigningProvider(providerType, providerOptions);
  const signResult = await provider.signXmlDigest(Buffer.from(signedInfoC14n, 'utf8'), signerIdentity);

  // Build final Signature XML (strip redundant xmlns on SignedInfo/Object since root Signature declares default xmlns)
  const stripRootNs = (xml) => xml.replace(` xmlns="${XMLDSIG_NS}"`, '');
  const x509ChainXml = [
    `<X509Certificate>${signResult.certDerBase64}</X509Certificate>`,
    signResult.caCertDerBase64 ? `<X509Certificate>${signResult.caCertDerBase64}</X509Certificate>` : '',
  ].join('');

  const fullSignatureXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Signature xmlns="${XMLDSIG_NS}" Id="idPackageSignature">` +
    stripRootNs(signedInfoXml) +
    `<SignatureValue>${signResult.signatureValueBase64}</SignatureValue>` +
    `<KeyInfo><X509Data>${x509ChainXml}</X509Data></KeyInfo>` +
    stripRootNs(packageObjectXml) +
    stripRootNs(officeObjectXml) +
    `</Signature>`;

  const nextIdx = getNextSignatureIndex(zip);
  const sigFileName = `sig${nextIdx}.xml`;
  const sigPartPath = `_xmlsignatures/${sigFileName}`;

  // 1. Add origin.sigs if missing
  if (!zip.file('_xmlsignatures/origin.sigs')) {
    zip.file('_xmlsignatures/origin.sigs', '');
  }

  // 2. Update _xmlsignatures/_rels/origin.sigs.rels
  const originRelsFile = zip.file('_xmlsignatures/_rels/origin.sigs.rels');
  const existingOriginRelsXml = originRelsFile ? await originRelsFile.async('string') : '';
  zip.file(
    '_xmlsignatures/_rels/origin.sigs.rels',
    updateOriginSigsRels(existingOriginRelsXml, sigFileName)
  );

  // 3. Add _xmlsignatures/sigN.xml
  zip.file(sigPartPath, fullSignatureXml);

  // 4. Ensure _rels/.rels has digital-signature/origin
  const rootRelsFile = zip.file('_rels/.rels');
  if (rootRelsFile) {
    const rootRelsXml = await rootRelsFile.async('string');
    zip.file('_rels/.rels', ensureRootRelsHasOrigin(rootRelsXml));
  }

  // 5. Update [Content_Types].xml
  zip.file('[Content_Types].xml', ensureContentTypesForSignature(ctXml, `/${sigPartPath}`));

  const signedBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    signedBuffer,
    signatureIndex: nextIdx,
    signaturePartPath: sigPartPath,
    fileSha256: sha256Hex(signedBuffer),
    signedAt: signedAt.toISOString(),
    signResult,
  };
}

/**
 * Cryptographically verify all embedded OOXML signatures inside an .xlsx buffer.
 * Distinguishes package integrity (valid signature + all referenced parts intact)
 * from certificate trust (Test CA vs public trusted CA).
 */
async function verifyOoxmlSignatures(xlsxBuffer) {
  const zip = await JSZip.loadAsync(xlsxBuffer);
  const sigPaths = [];
  zip.forEach((relativePath, fileObj) => {
    if (!fileObj.dir && /^_xmlsignatures\/sig\d+\.xml$/i.test(relativePath)) {
      sigPaths.push(relativePath);
    }
  });
  sigPaths.sort((a, b) => {
    const na = Number(a.match(/sig(\d+)\.xml/i)[1]);
    const nb = Number(b.match(/sig(\d+)\.xml/i)[1]);
    return na - nb;
  });

  const results = [];

  for (const sigPath of sigPaths) {
    const sigXml = await zip.file(sigPath).async('string');
    const doc = new DOMParser().parseFromString(sigXml, 'text/xml');
    const c14n = new C14nCanonicalization();

    const signedInfoEl = doc.getElementsByTagNameNS(XMLDSIG_NS, 'SignedInfo')[0];
    const sigValueEl = doc.getElementsByTagNameNS(XMLDSIG_NS, 'SignatureValue')[0];
    const certEls = doc.getElementsByTagNameNS(XMLDSIG_NS, 'X509Certificate');
    const sigTimeEl = doc.getElementsByTagNameNS(OPC_DIGSIG_NS, 'Value')[0];
    const commentsEl = doc.getElementsByTagNameNS(OFFICE_DIGSIG_NS, 'SignatureComments')[0];
    const signerTextEl = doc.getElementsByTagNameNS(OFFICE_DIGSIG_NS, 'SignatureText')[0];

    const reasons = [];
    let cryptoSignatureValid = false;
    let objectsDigestValid = true;
    let manifestPartsValid = true;

    if (!signedInfoEl || !sigValueEl || !certEls.length) {
      results.push({
        signaturePart: sigPath,
        integrityValid: false,
        reasons: ['Thiếu SignedInfo, SignatureValue hoặc X509Certificate'],
      });
      continue;
    }

    // 1. Verify RSA-SHA256 signature over canonicalized SignedInfo
    const certDerB64 = String(certEls[0].textContent || '').replace(/\s+/g, '');
    const certPem = `-----BEGIN CERTIFICATE-----\n${certDerB64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----`;
    const signedInfoC14n = c14n.process(signedInfoEl, {});
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(Buffer.from(signedInfoC14n, 'utf8'));
    verifier.end();
    const sigBuf = Buffer.from(String(sigValueEl.textContent || '').replace(/\s+/g, ''), 'base64');
    cryptoSignatureValid = verifier.verify(certPem, sigBuf);
    if (!cryptoSignatureValid) {
      reasons.push('Chữ ký mật mã RSA-SHA256 trên SignedInfo không khớp');
    }

    // 2. Verify Reference digests in SignedInfo (#idPackageObject, #idOfficeObject)
    const objectEls = doc.getElementsByTagNameNS(XMLDSIG_NS, 'Object');
    const objectById = new Map();
    for (let i = 0; i < objectEls.length; i++) {
      const id = objectEls[i].getAttribute('Id');
      if (id) objectById.set(`#${id}`, objectEls[i]);
    }

    const signedInfoRefs = signedInfoEl.getElementsByTagNameNS(XMLDSIG_NS, 'Reference');
    for (let i = 0; i < signedInfoRefs.length; i++) {
      const refEl = signedInfoRefs[i];
      const uri = refEl.getAttribute('URI');
      const expectedDigest = String(
        refEl.getElementsByTagNameNS(XMLDSIG_NS, 'DigestValue')[0]?.textContent || ''
      ).trim();
      const targetObj = objectById.get(uri);
      if (!targetObj) {
        objectsDigestValid = false;
        reasons.push(`Không tìm thấy Object ${uri}`);
        continue;
      }
      const actualDigest = sha256Base64(c14n.process(targetObj, {}));
      if (actualDigest !== expectedDigest) {
        objectsDigestValid = false;
        reasons.push(`Sai lệch digest của ${uri}`);
      }
    }

    // 3. Verify every Manifest part digest inside #idPackageObject
    const pkgObj = objectById.get('#idPackageObject');
    const manifestEl = pkgObj ? pkgObj.getElementsByTagNameNS(XMLDSIG_NS, 'Manifest')[0] : null;
    if (manifestEl) {
      const partRefs = manifestEl.getElementsByTagNameNS(XMLDSIG_NS, 'Reference');
      for (let i = 0; i < partRefs.length; i++) {
        const refEl = partRefs[i];
        const rawUri = String(refEl.getAttribute('URI') || '');
        const partPath = rawUri.split('?')[0].replace(/^\/+/, '');
        const expectedDigest = String(
          refEl.getElementsByTagNameNS(XMLDSIG_NS, 'DigestValue')[0]?.textContent || ''
        ).trim();

        const zipEntry = zip.file(partPath);
        if (!zipEntry) {
          manifestPartsValid = false;
          reasons.push(`Thiếu thành phần ${partPath} trong tệp Excel`);
          continue;
        }

        const relRefEls = refEl.getElementsByTagNameNS(OPC_DIGSIG_NS, 'RelationshipReference');
        if (relRefEls.length > 0) {
          const sourceIds = [];
          for (let j = 0; j < relRefEls.length; j++) {
            sourceIds.push(relRefEls[j].getAttribute('SourceId'));
          }
          const relsXml = await zipEntry.async('string');
          const transformedC14n = applyRelationshipTransformAndC14n(relsXml, sourceIds);
          const actualDigest = sha256Base64(transformedC14n);
          if (actualDigest !== expectedDigest) {
            manifestPartsValid = false;
            reasons.push(`Thành phần quan hệ ${partPath} đã bị thay đổi`);
          }
        } else {
          const buf = await zipEntry.async('nodebuffer');
          const actualDigest = sha256Base64(buf);
          if (actualDigest !== expectedDigest) {
            manifestPartsValid = false;
            reasons.push(`Nội dung ${partPath} đã bị thay đổi sau khi ký`);
          }
        }
      }
    }

    const integrityValid = cryptoSignatureValid && objectsDigestValid && manifestPartsValid;
    results.push({
      signaturePart: sigPath,
      integrityValid,
      cryptoSignatureValid,
      objectsDigestValid,
      manifestPartsValid,
      signedAt: sigTimeEl ? String(sigTimeEl.textContent || '').trim() : null,
      signerText: signerTextEl ? String(signerTextEl.textContent || '').trim() : '',
      comment: commentsEl ? String(commentsEl.textContent || '').trim() : '',
      reasons,
    });
  }

  return {
    signatureCount: results.length,
    allValid: results.length > 0 && results.every((r) => r.integrityValid),
    fileSha256: sha256Hex(xlsxBuffer),
    signatures: results,
  };
}

module.exports = {
  signXlsxBuffer,
  verifyOoxmlSignatures,
  sha256Hex,
};
