const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { buildSampleThreeSheetXlsx } = require('../scripts/spike_ooxml_multisign');
const { signXlsxBuffer, verifyOoxmlSignatures } = require('../services/ooxmlSignature.service');

test('OOXML 3-level sequential signing preserves all earlier signatures and detects 1-cell tampering', async () => {
  const tmpCertDir = fs.mkdtempSync(path.join(os.tmpdir(), 'examguard-certs-'));
  try {
    const baseBuf = await buildSampleThreeSheetXlsx();

    const sig1 = await signXlsxBuffer(baseBuf, {
      signerIdentity: { signerKey: 'p1', commonName: 'Giam Thi 1', email: 'p1@test.local', orgUnit: 'Giam thi 1' },
      signerRoleLabel: 'Giam thi 1',
      providerOptions: { certStoreDir: tmpCertDir },
    });
    const v1 = await verifyOoxmlSignatures(sig1.signedBuffer);
    assert.equal(v1.signatureCount, 1);
    assert.equal(v1.allValid, true);

    const sig2 = await signXlsxBuffer(sig1.signedBuffer, {
      signerIdentity: { signerKey: 'p2', commonName: 'Giam Thi 2', email: 'p2@test.local', orgUnit: 'Giam thi 2' },
      signerRoleLabel: 'Giam thi 2',
      providerOptions: { certStoreDir: tmpCertDir },
    });
    const v2 = await verifyOoxmlSignatures(sig2.signedBuffer);
    assert.equal(v2.signatureCount, 2);
    assert.equal(v2.allValid, true);

    const sig3 = await signXlsxBuffer(sig2.signedBuffer, {
      signerIdentity: { signerKey: 'eo', commonName: 'Phong Khao Thi', email: 'eo@test.local', orgUnit: 'Phong Khao Thi' },
      signerRoleLabel: 'Phong Khao Thi',
      providerOptions: { certStoreDir: tmpCertDir },
    });
    const v3 = await verifyOoxmlSignatures(sig3.signedBuffer);
    assert.equal(v3.signatureCount, 3);
    assert.equal(v3.allValid, true);
    assert.deepEqual(
      v3.signatures.map((s) => s.signaturePart),
      ['_xmlsignatures/sig1.xml', '_xmlsignatures/sig2.xml', '_xmlsignatures/sig3.xml']
    );

    // Tamper 1 cell on a copy (ExcelJS stores string values in xl/sharedStrings.xml)
    const zip = await JSZip.loadAsync(sig3.signedBuffer);
    const targetPart = zip.file('xl/sharedStrings.xml') ? 'xl/sharedStrings.xml' : 'xl/worksheets/sheet1.xml';
    const xml = await zip.file(targetPart).async('string');
    const mutated = xml.replace('LAB-P302', 'LAB-FAKE');
    assert.notEqual(mutated, xml, 'Tamper replacement must actually modify cell data');
    zip.file(targetPart, mutated);
    const tamperedBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const vt = await verifyOoxmlSignatures(tamperedBuf);
    assert.equal(vt.signatureCount, 3);
    assert.equal(vt.allValid, false);
    assert.equal(vt.signatures.every((s) => s.integrityValid === false), true);
  } finally {
    fs.rmSync(tmpCertDir, { recursive: true, force: true });
  }
});
