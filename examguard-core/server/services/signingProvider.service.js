/**
 * SigningProvider Abstraction (Phase 1 & Phase 2 Unified Contract)
 *
 * Phase 1: TEST_CERT — signs OOXML SignedInfo C14N bytes using local Test CA certificates.
 * Phase 2: REMOTE_SIGNING & USB_TOKEN — plug into the exact same signXmlDigest() contract
 *          without changing the OOXML packager, approval state machine, or verification flow.
 */
const crypto = require('crypto');
const testCertService = require('./testCert.service');

class BaseSigningProvider {
  constructor(providerType) {
    this.providerType = providerType;
  }

  /**
   * @param {Buffer|string} signedInfoC14nBytes - Canonicalized <SignedInfo> XML bytes
   * @param {Object} signerIdentity - { signerKey, commonName, email, orgUnit }
   * @returns {Promise<{
   *   providerType: string,
   *   signatureValueBase64: string,
   *   certDerBase64: string,
   *   caCertDerBase64?: string,
   *   certSubject: string,
   *   certIssuer: string,
   *   certSerial: string,
   *   certThumbprint: string
   * }>}
   */
  // eslint-disable-next-line no-unused-vars
  async signXmlDigest(signedInfoC14nBytes, signerIdentity) {
    throw new Error('signXmlDigest() must be implemented by subclass');
  }
}

class TestCertSigningProvider extends BaseSigningProvider {
  constructor(certStoreDir = testCertService.CERT_STORE_DIR) {
    super('TEST_CERT');
    this.certStoreDir = certStoreDir;
  }

  async signXmlDigest(signedInfoC14nBytes, signerIdentity) {
    const certBundle = testCertService.getOrCreateSignerTestCert(
      signerIdentity,
      this.certStoreDir
    );
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(Buffer.isBuffer(signedInfoC14nBytes) ? signedInfoC14nBytes : Buffer.from(signedInfoC14nBytes, 'utf8'));
    signer.end();
    const signatureBuffer = signer.sign(certBundle.keyPem);

    return {
      providerType: this.providerType,
      signatureValueBase64: signatureBuffer.toString('base64'),
      certDerBase64: certBundle.certDerBase64,
      caCertDerBase64: certBundle.caCertDerBase64,
      certSubject: certBundle.subject,
      certIssuer: certBundle.issuer,
      certSerial: certBundle.serialNumber,
      certThumbprint: certBundle.thumbprint,
    };
  }
}

class RemoteSigningProvider extends BaseSigningProvider {
  constructor() {
    super('REMOTE_SIGNING');
  }

  async signXmlDigest() {
    const err = new Error(
      'Ký số từ xa (Remote Signing - Giai đoạn 2) chưa cấu hình nhà cung cấp CA. Vui lòng chọn phương thức Chứng thư thử nghiệm (TEST_CERT) ở Giai đoạn 1.'
    );
    err.status = 501;
    err.code = 'SIGNING_PROVIDER_NOT_CONFIGURED';
    throw err;
  }
}

class UsbTokenSigningProvider extends BaseSigningProvider {
  constructor() {
    super('USB_TOKEN');
  }

  async signXmlDigest() {
    const err = new Error(
      'Ký số USB Token (PKCS#11 - Giai đoạn 2) chưa cấu hình kết nối thiết bị ký. Vui lòng chọn phương thức Chứng thư thử nghiệm (TEST_CERT) ở Giai đoạn 1.'
    );
    err.status = 501;
    err.code = 'SIGNING_PROVIDER_NOT_CONFIGURED';
    throw err;
  }
}

function getSigningProvider(providerType = 'TEST_CERT', options = {}) {
  const normalized = String(providerType || 'TEST_CERT').toUpperCase();
  if (normalized === 'REMOTE_SIGNING') return new RemoteSigningProvider(options);
  if (normalized === 'USB_TOKEN') return new UsbTokenSigningProvider(options);
  return new TestCertSigningProvider(options.certStoreDir);
}

module.exports = {
  BaseSigningProvider,
  TestCertSigningProvider,
  RemoteSigningProvider,
  UsbTokenSigningProvider,
  getSigningProvider,
};
