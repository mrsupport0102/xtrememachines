/**
 * Xtreme Machines – lokal udviklingsserver
 */

const path = require('path');
const { createApp } = require('./createApp');

const PORT = process.env.PORT || 8765;
const IS_DEV = process.env.NODE_ENV !== 'production';
const app = createApp({ serveStatic: true, liveReload: IS_DEV });

if (IS_DEV) {
  require('livereload').createServer().watch([
    path.join(__dirname, '..'),
  ], { ignore: ['node_modules', 'data', '.git'] });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Xtreme Machines kører på port ${PORT}`);
  console.log(`Adminpanel: /admin`);
  if (IS_DEV) console.log('Live reload: aktiv');
});
