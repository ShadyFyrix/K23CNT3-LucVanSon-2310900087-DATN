const express = require('express');
const path = require('path');

function preventCaching(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

module.exports = function serveClient(app, clientDist) {
  app.use(express.static(clientDist, {
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) preventCaching(res);
    }
  }));
  app.use('/assets', (req, res) => {
    preventCaching(res);
    res.status(404).type('text/plain').send('Asset not found');
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    preventCaching(res);
    res.sendFile(path.join(clientDist, 'index.html'));
  });
};
