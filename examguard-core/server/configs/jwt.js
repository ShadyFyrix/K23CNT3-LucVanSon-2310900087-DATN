const { getSecret } = require('./envValidator');

module.exports = {
  get secret() {
    return getSecret('JWT_SECRET', 'examguard_default_secret');
  },
  get refreshSecret() {
    return getSecret('JWT_REFRESH_SECRET', 'examguard_default_refresh_secret');
  },
  expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES || '7d',
};
