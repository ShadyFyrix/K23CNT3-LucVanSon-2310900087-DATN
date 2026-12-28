/**
 * Test Certificate Authority & PKCS#12 Test Certificate Manager (Phase 1 — Demo / Defense)
 * Pure JS using node-forge (no external OpenSSL binary required).
 * Generates a persistent ExamGuard Test Root CA and per-user X.509 RSA-2048 certificates.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const forge = require('node-forge');

const CERT_STORE_DIR = path.join(__dirname, '..', '..', 'uploads', 'test-certs');

// Reverse map for Windows-1252 0x80..0x9F characters that sometimes appear in mojibake strings
const CP1252_REVERSE_MAP = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84,
  0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

/**
 * Safely repair UTF-8 text that was decoded as Latin-1 / Windows-1252 (e.g. node-forge X.509 UTF8String reload).
 * Leaves valid ASCII and valid Vietnamese Unicode strings completely untouched.
 */
function repairUtf8Mojibake(input) {
  if (typeof input !== 'string' || !input) return input || '';
  const bytes = [];
  let hasNonAsciiByte = false;
  for (let i = 0; i < input.length; i++) {
    const cp = input.charCodeAt(i);
    if (cp <= 0xff) {
      if (cp >= 0x80) hasNonAsciiByte = true;
      bytes.push(cp);
    } else if (CP1252_REVERSE_MAP[cp] !== undefined) {
      hasNonAsciiByte = true;
      bytes.push(CP1252_REVERSE_MAP[cp]);
    } else {
      // Already contains true Unicode code points outside Latin-1/CP1252 (e.g. Vietnamese 'ả', 'ị')
      return input;
    }
  }
  if (!hasNonAsciiByte) return input;
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const decoded = decoder.decode(Uint8Array.from(bytes));
    return decoded && !decoded.includes('\uFFFD') ? decoded : input;
  } catch {
    return input;
  }
}

function formatForgeAttrValue(attr) {
  const raw = String(attr?.value ?? '');
  if (attr?.valueTagClass === forge.asn1.Type.UTF8) {
    return repairUtf8Mojibake(raw);
  }
  return repairUtf8Mojibake(raw);
}

function formatCertDn(certPem, fallbackAttrs) {
  try {
    if (certPem && typeof crypto.X509Certificate === 'function') {
      const x509 = new crypto.X509Certificate(certPem);
      const raw = fallbackAttrs === 'issuer' ? x509.issuer : x509.subject;
      if (raw) {
        return repairUtf8Mojibake(
          raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .join(', ')
        );
      }
    }
  } catch {
    // Fallback to forge attributes below
  }
  if (Array.isArray(fallbackAttrs)) {
    return fallbackAttrs
      .map((a) => `${a.shortName || a.name}=${formatForgeAttrValue(a)}`)
      .join(', ');
  }
  return '';
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function randomSerialHex() {
  // Positive 16-byte serial (clear MSB so ASN.1 INTEGER is positive)
  const buf = crypto.randomBytes(16);
  buf[0] &= 0x7f;
  if (buf[0] === 0) buf[0] = 0x01;
  return buf.toString('hex');
}

function certToDerBase64(cert) {
  const asn1 = forge.pki.certificateToAsn1(cert);
  const derBytes = forge.asn1.toDer(asn1).getBytes();
  return Buffer.from(derBytes, 'binary').toString('base64');
}

function certThumbprintSha256(cert) {
  const derBuf = Buffer.from(certToDerBase64(cert), 'base64');
  return crypto.createHash('sha256').update(derBuf).digest('hex').toUpperCase();
}

function getOrCreateTestCA(storeDir = CERT_STORE_DIR) {
  ensureDir(storeDir);
  const caCertPath = path.join(storeDir, 'examguard-test-ca.crt.pem');
  const caKeyPath = path.join(storeDir, 'examguard-test-ca.key.pem');

  if (fs.existsSync(caCertPath) && fs.existsSync(caKeyPath)) {
    const certPem = fs.readFileSync(caCertPath, 'utf8');
    const keyPem = fs.readFileSync(caKeyPath, 'utf8');
    const cert = forge.pki.certificateFromPem(certPem);
    const privateKey = forge.pki.privateKeyFromPem(keyPem);
    return {
      cert,
      privateKey,
      certPem,
      certDerBase64: certToDerBase64(cert),
      thumbprint: certThumbprintSha256(cert),
      caCertPath,
    };
  }

  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, workers: -1 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerialHex();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 5 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 5 * 365 * 24 * 60 * 60 * 1000);

  const attrs = [
    { name: 'commonName', value: 'ExamGuard Test Root CA' },
    { name: 'organizationName', value: 'ExamGuard AI Testing Authority' },
    { name: 'organizationalUnitName', value: 'Phong Khao Thi - Demo CA' },
    { name: 'countryName', value: 'VN' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  fs.writeFileSync(caCertPath, certPem, 'utf8');
  fs.writeFileSync(caKeyPath, keyPem, 'utf8');

  return {
    cert,
    privateKey: keys.privateKey,
    certPem,
    certDerBase64: certToDerBase64(cert),
    thumbprint: certThumbprintSha256(cert),
    caCertPath,
  };
}

/**
 * Get or issue a persistent test X.509 certificate for a signer (Proctor 1, Proctor 2, Exam Office).
 */
function getOrCreateSignerTestCert(
  { signerKey, commonName, email, orgUnit = 'Can bo coi thi' },
  storeDir = CERT_STORE_DIR
) {
  ensureDir(storeDir);
  const safeKey = String(signerKey || email || commonName || 'signer')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);

  const certPath = path.join(storeDir, `signer_${safeKey}.crt.pem`);
  const keyPath = path.join(storeDir, `signer_${safeKey}.key.pem`);
  const ca = getOrCreateTestCA(storeDir);

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    const certPem = fs.readFileSync(certPath, 'utf8');
    const keyPem = fs.readFileSync(keyPath, 'utf8');
    const cert = forge.pki.certificateFromPem(certPem);
    const privateKey = forge.pki.privateKeyFromPem(keyPem);
    return {
      cert,
      privateKey,
      certPem,
      keyPem,
      certDerBase64: certToDerBase64(cert),
      caCertDerBase64: ca.certDerBase64,
      serialNumber: cert.serialNumber,
      thumbprint: certThumbprintSha256(cert),
      subject: formatCertDn(certPem, 'subject') || formatCertDn(null, cert.subject.attributes),
      issuer: formatCertDn(certPem, 'issuer') || formatCertDn(null, cert.issuer.attributes),
      notBefore: cert.validity.notBefore,
      notAfter: cert.validity.notAfter,
    };
  }

  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, workers: -1 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerialHex();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 5 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 2 * 365 * 24 * 60 * 60 * 1000);

  // Strip accents for X.509 PrintableString safety while keeping UTF8 CN readable
  const safeCN = String(commonName || 'ExamGuard Signer').trim();
  const safeOU = String(orgUnit || 'ExamGuard Staff').trim();
  const subjectAttrs = [
    { name: 'commonName', value: safeCN, valueTagClass: forge.asn1.Type.UTF8 },
    { name: 'organizationalUnitName', value: safeOU, valueTagClass: forge.asn1.Type.UTF8 },
    { name: 'organizationName', value: 'ExamGuard AI (Test Cert)', valueTagClass: forge.asn1.Type.UTF8 },
    { name: 'countryName', value: 'VN' },
  ];
  if (email) {
    subjectAttrs.push({ name: 'emailAddress', value: String(email).trim() });
  }

  cert.setSubject(subjectAttrs);
  cert.setIssuer(ca.cert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    {
      name: 'keyUsage',
      digitalSignature: true,
      nonRepudiation: true,
      critical: true,
    },
    {
      name: 'extKeyUsage',
      emailProtection: true,
      codeSigning: true,
      '1.3.6.1.4.1.311.10.3.12': true, // Microsoft Document Signing EKU
    },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: true },
  ]);

  cert.sign(ca.privateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);
  fs.writeFileSync(certPath, certPem, 'utf8');
  fs.writeFileSync(keyPath, keyPem, 'utf8');

  return {
    cert,
    privateKey: keys.privateKey,
    certPem,
    keyPem,
    certDerBase64: certToDerBase64(cert),
    caCertDerBase64: ca.certDerBase64,
    serialNumber: cert.serialNumber,
    thumbprint: certThumbprintSha256(cert),
    subject: formatCertDn(certPem, 'subject') || formatCertDn(null, cert.subject.attributes),
    issuer: formatCertDn(certPem, 'issuer') || formatCertDn(null, cert.issuer.attributes),
    notBefore: cert.validity.notBefore,
    notAfter: cert.validity.notAfter,
  };
}

module.exports = {
  CERT_STORE_DIR,
  getOrCreateTestCA,
  getOrCreateSignerTestCert,
  certToDerBase64,
  certThumbprintSha256,
  repairUtf8Mojibake,
};
