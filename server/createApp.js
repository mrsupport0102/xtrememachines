/**
 * Xtreme Machines – Express app (lokal server + Netlify Functions)
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { createStorage } = require('./storage');
const {
  getSiteBaseUrl,
  normalizeProduct,
  normalizeProducts,
  normalizeStoredImages,
  sanitizeSpecsInput,
} = require('./productUtils');
const {
  isAuthenticated,
  setAuthCookie,
  clearAuthCookie,
  safeEqual,
} = require('./auth');

const ROOT = path.join(__dirname, '..');
const STORAGE_ROOT = process.env.STORAGE_ROOT || path.join(ROOT, 'data');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'xtreme2026';
const SESSION_SECRET = process.env.SESSION_SECRET || 'xtreme-dev-secret-change-me';
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const IS_NETLIFY = process.env.NETLIFY === 'true' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);

const storage = createStorage({ root: ROOT, storageRoot: STORAGE_ROOT });

function createApp({ serveStatic = true, liveReload = false } = {}) {
  const app = express();

  if (liveReload) {
    app.use(require('connect-livereload')());
  }

  if (IS_PRODUCTION) {
    app.set('trust proxy', 1);
  }

  app.use(express.json({ limit: '12mb' }));

  function requireAuth(req, res, next) {
    if (isAuthenticated(req, SESSION_SECRET)) return next();
    res.status(401).json({ error: 'Ikke logget ind' });
  }

  async function readAndMigrateProducts() {
    const products = await storage.readProducts();
    return migrateProducts(products);
  }

  async function migrateProducts(products) {
    let changed = false;
    const base = Date.now() - products.length * 86400000;

    const migrated = products.map((p, index) => {
      const next = { ...p };
      if (!next.status) {
        next.status = 'available';
        changed = true;
      }
      if (!next.createdAt) {
        next.createdAt = new Date(base + index * 86400000).toISOString();
        changed = true;
      }
      if (!next.updatedAt) {
        next.updatedAt = next.createdAt;
        changed = true;
      }
      if (next.status === 'sold' && !next.badge) {
        next.badge = 'Solgt';
        changed = true;
      }
      return next;
    });

    if (migrated.some(p => typeof p.sortOrder !== 'number')) {
      const ranked = [...migrated].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      ranked.forEach((product, index) => {
        const target = migrated.find(p => p.id === product.id);
        if (target && typeof target.sortOrder !== 'number') {
          target.sortOrder = index;
          changed = true;
        }
      });
    }

    if (changed) {
      try {
        await storage.writeProducts(migrated);
      } catch (err) {
        console.error('migrateProducts write skipped:', err.message);
      }
    }
    return migrated;
  }

  function sortByDisplayOrder(products) {
    return [...products].sort((a, b) => {
      const ao = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const bo = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  }

  function isListableProduct(product) {
    return product.status === 'available' || product.status === 'draft';
  }

  function isRemovedProduct(product) {
    return product.status === 'archived' || product.status === 'sold';
  }

  function nextSortOrder(products) {
    const orders = products
      .filter(isListableProduct)
      .map(p => (typeof p.sortOrder === 'number' ? p.sortOrder : -1));
    return orders.length ? Math.max(...orders) + 1 : 0;
  }

  function nextProductId(products) {
    const max = products.reduce((m, p) => Math.max(m, parseInt(p.id, 10) || 0), 0);
    return String(max + 1);
  }

  function normalizePrice(value) {
    if (value == null || value === '') return null;
    const cleaned = String(value).replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
    const num = parseFloat(cleaned);
    if (Number.isNaN(num)) return null;
    return Math.round(num).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function sanitizeProductInput(body, req) {
    const baseUrl = getSiteBaseUrl(req);
    const title = String(body.title || '').trim();
    const { description } = sanitizeSpecsInput(body);
    const price = normalizePrice(body.price);
    const downPayment = body.downPayment ? normalizePrice(body.downPayment) : null;
    const monthly = body.monthly ? normalizePrice(body.monthly) : null;
    const note = body.note ? String(body.note).trim() : null;
    const rawImages = Array.isArray(body.images) ? body.images.filter(Boolean) : [];
    const { images, image } = normalizeStoredImages(rawImages, body.image || rawImages[0] || '', baseUrl);

    if (!title) throw new Error('Titel er påkrævet');
    if (!description) throw new Error('Udfyld mindst én specifikation');
    if (!price) throw new Error('Pris er påkrævet');
    if (!images.length) throw new Error('Mindst ét billede er påkrævet');
    if (!image || !images.includes(image)) throw new Error('Hovedbillede skal være valgt');

    return { title, description, price, downPayment, monthly, note, images, image };
  }

  function respondProduct(res, req, product) {
    const baseUrl = getSiteBaseUrl(req);
    res.json(normalizeProduct(product, baseUrl));
  }

  function respondProducts(res, req, products) {
    const baseUrl = getSiteBaseUrl(req);
    res.json(normalizeProducts(products, baseUrl));
  }

  function getPublicProducts(products) {
    return sortByDisplayOrder(products.filter(p => p.status === 'available'));
  }

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 20 },
    fileFilter(_req, file, cb) {
      if (/^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.mimetype)) cb(null, true);
      else cb(new Error('Kun billedfiler er tilladt'));
    },
  });

  // ---- Public API ----

  app.get('/api/products', async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      respondProducts(res, req, getPublicProducts(products));
    } catch {
      res.status(500).json({ error: 'Kunne ikke hente motorcykler' });
    }
  });

  app.get('/api/products/:id', async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const product = products.find(p => p.id === req.params.id);
      if (!product || product.status === 'draft' || isRemovedProduct(product)) {
        return res.status(404).json({ error: 'Ikke fundet' });
      }
      respondProduct(res, req, product);
    } catch {
      res.status(500).json({ error: 'Kunne ikke hente motorcykel' });
    }
  });

  app.get('/api/images/bikes/:productId/:filename', serveBikeImage);
  app.get('/assets/images/bikes/:productId/:filename', serveBikeImage);

  async function serveBikeImage(req, res) {
    try {
      const data = await storage.getImage(req.params.productId, req.params.filename);
      if (!data || !Buffer.isBuffer(data) || !isValidJpegBuffer(data)) {
        return res.status(404).end();
      }
      res.set({
        'Content-Type': 'image/jpeg',
        'Content-Length': String(data.length),
        'Cache-Control': 'public, max-age=86400',
        'X-XM-Images': 'v4',
      });
      res.end(data);
    } catch (err) {
      console.error('getImage fejlede:', err.message);
      res.status(404).end();
    }
  }

  function pruneImageData(imageData, images) {
    if (!imageData || typeof imageData !== 'object') return imageData || undefined;
    const filenames = new Set((images || []).map(url => String(url).split('/').pop()).filter(Boolean));
    const next = {};
    for (const [name, data] of Object.entries(imageData)) {
      if (filenames.has(name)) next[name] = data;
    }
    return Object.keys(next).length ? next : undefined;
  }

  function isValidJpegBuffer(buf) {
    return buf.length > 100 && buf[0] === 0xff && buf[1] === 0xd8;
  }

  // ---- Admin auth ----

  app.post('/api/admin/login', (req, res) => {
    const { password } = req.body || {};
    if (!password || !safeEqual(password, ADMIN_PASSWORD)) {
      return res.status(401).json({ error: 'Forkert adgangskode' });
    }
    setAuthCookie(res, SESSION_SECRET, IS_PRODUCTION);
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (req, res) => {
    clearAuthCookie(res, IS_PRODUCTION);
    res.json({ ok: true });
  });

  app.get('/api/admin/me', (req, res) => {
    res.json({ loggedIn: isAuthenticated(req, SESSION_SECRET) });
  });

  // ---- Admin products ----

  app.get('/api/admin/products', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const active = sortByDisplayOrder(products.filter(isListableProduct));
      const removed = products
        .filter(isRemovedProduct)
        .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      respondProducts(res, req, [...active, ...removed]);
    } catch {
      res.status(500).json({ error: 'Kunne ikke hente motorcykler' });
    }
  });

  app.get('/api/admin/products/:id', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const product = products.find(p => p.id === req.params.id);
      if (!product) return res.status(404).json({ error: 'Ikke fundet' });
      respondProduct(res, req, product);
    } catch {
      res.status(500).json({ error: 'Kunne ikke hente motorcykel' });
    }
  });

  async function saveProductRecord(products, product) {
    if (typeof storage.writeProduct === 'function') {
      await storage.writeProduct(product);
      return;
    }
    await storage.writeProducts(products);
  }

  app.post('/api/admin/products/draft', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const title = String(req.body.title || 'Ny motorcykel').trim();
      const { description } = sanitizeSpecsInput({
        ...req.body,
        description: req.body.description || 'Udfyld specifikationer',
      });
      const now = new Date().toISOString();
      const product = {
        id: nextProductId(products),
        title,
        description,
        price: normalizePrice(req.body.price) || '0',
        downPayment: req.body.downPayment ? normalizePrice(req.body.downPayment) : null,
        monthly: req.body.monthly ? normalizePrice(req.body.monthly) : null,
        note: req.body.note ? String(req.body.note).trim() : null,
        images: [],
        image: '',
        status: 'draft',
        sortOrder: nextSortOrder(products),
        createdAt: now,
        updatedAt: now,
      };
      products.unshift(product);
      await saveProductRecord(products, product);
      respondProduct(res, req, product);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/admin/products', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const data = sanitizeProductInput(req.body, req);
      const now = new Date().toISOString();
      const product = {
        id: nextProductId(products),
        ...data,
        status: 'available',
        sortOrder: nextSortOrder(products),
        createdAt: now,
        updatedAt: now,
      };
      products.unshift(product);
      await saveProductRecord(products, product);
      respondProduct(res, req, product);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/admin/products/:id', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const index = products.findIndex(p => p.id === req.params.id);
      if (index === -1) return res.status(404).json({ error: 'Ikke fundet' });

      const data = sanitizeProductInput(req.body, req);
      const existing = products[index];
      const imageData = pruneImageData(existing.imageData, data.images);
      const nextStatus = isRemovedProduct(existing) ? existing.status : 'available';
      const sortOrder = typeof existing.sortOrder === 'number'
        ? existing.sortOrder
        : nextSortOrder(products);
      products[index] = {
        ...existing,
        ...data,
        imageData,
        id: existing.id,
        status: nextStatus,
        sortOrder,
        badge: undefined,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      };
      delete products[index].badge;

      await saveProductRecord(products, products[index]);
      respondProduct(res, req, products[index]);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.patch('/api/admin/products/order', requireAuth, async (req, res) => {
    try {
      const order = Array.isArray(req.body?.order) ? req.body.order.map(String) : [];
      if (!order.length) {
        return res.status(400).json({ error: 'Rækkefølge mangler' });
      }

      const products = await readAndMigrateProducts();
      const activeIds = new Set(products.filter(isListableProduct).map(p => p.id));
      const validOrder = order.filter(id => activeIds.has(id));

      if (!validOrder.length) {
        return res.status(400).json({ error: 'Ingen gyldige motorcykler i rækkefølgen' });
      }

      validOrder.forEach((id, index) => {
        const product = products.find(p => p.id === id);
        if (product) {
          product.sortOrder = index;
          product.updatedAt = new Date().toISOString();
        }
      });

      await storage.writeProducts(products);
      respondProducts(res, req, sortByDisplayOrder(products.filter(isListableProduct)));
    } catch {
      res.status(500).json({ error: 'Kunne ikke gemme rækkefølge' });
    }
  });

  app.patch('/api/admin/products/:id/restore', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const index = products.findIndex(p => p.id === req.params.id);
      if (index === -1) return res.status(404).json({ error: 'Ikke fundet' });

      products[index].status = 'available';
      products[index].sortOrder = nextSortOrder(products);
      delete products[index].badge;
      products[index].updatedAt = new Date().toISOString();

      await saveProductRecord(products, products[index]);
      respondProduct(res, req, products[index]);
    } catch {
      res.status(500).json({ error: 'Kunne ikke gendanne motorcykel' });
    }
  });

  app.delete('/api/admin/products/:id', requireAuth, async (req, res) => {
    try {
      const products = await readAndMigrateProducts();
      const index = products.findIndex(p => p.id === req.params.id);
      if (index === -1) return res.status(404).json({ error: 'Ikke fundet' });

      products[index].status = 'archived';
      delete products[index].badge;
      products[index].updatedAt = new Date().toISOString();

      await saveProductRecord(products, products[index]);
      res.json({ ok: true, archived: true });
    } catch {
      res.status(500).json({ error: 'Kunne ikke fjerne motorcykel' });
    }
  });

  function parseUploadedImages(req) {
    if (req.files?.length) {
      return req.files.map(file => ({
        buffer: file.buffer,
        originalname: file.originalname,
      }));
    }

    if (Array.isArray(req.body?.images)) {
      return req.body.images
        .map(img => {
          const raw = String(img.data || '').replace(/^data:[^;]+;base64,/, '');
          if (!raw) return null;
          return {
            buffer: Buffer.from(raw, 'base64'),
            originalname: img.name || 'billede.jpg',
          };
        })
        .filter(Boolean);
    }

    return [];
  }

  app.delete('/api/admin/products/:id/images', requireAuth, async (req, res) => {
    try {
      const productId = req.params.id;
      const url = String(req.body?.url || '').trim();
      if (!url) return res.status(400).json({ error: 'Billede-URL mangler' });

      const baseUrl = getSiteBaseUrl(req);
      const relUrl = normalizeStoredImages([url], url, baseUrl).image;
      const filename = relUrl.split('/').pop();

      const products = await readAndMigrateProducts();
      const index = products.findIndex(p => p.id === productId);
      if (index === -1) return res.status(404).json({ error: 'Motorcykel ikke fundet' });

      const product = products[index];
      const images = (product.images || []).filter(img => {
        const rel = normalizeStoredImages([img], img, baseUrl).image;
        return rel !== relUrl;
      });

      let image = product.image;
      const mainRel = normalizeStoredImages([product.image], product.image, baseUrl).image;
      if (mainRel === relUrl) {
        image = images[0] || '';
      }

      const imageData = { ...(product.imageData || {}) };
      if (filename) delete imageData[filename];

      const updated = {
        ...product,
        images,
        image,
        imageData,
        updatedAt: new Date().toISOString(),
      };
      products[index] = updated;

      if (typeof storage.deleteImage === 'function' && filename) {
        await storage.deleteImage(productId, filename);
      }

      await saveProductRecord(products, updated);
      respondProduct(res, req, updated);
    } catch (err) {
      console.error('Slet billede fejlede:', err.message);
      res.status(400).json({ error: err.message || 'Kunne ikke slette billede' });
    }
  });

  app.post('/api/admin/products/:id/images', requireAuth, (req, res, next) => {
    if (req.is('multipart/form-data')) {
      return upload.array('images', 20)(req, res, next);
    }
    next();
  }, async (req, res) => {
    try {
      const productId = req.params.id;
      const products = await readAndMigrateProducts();
      if (!products.find(p => p.id === productId)) {
        return res.status(404).json({ error: 'Motorcykel ikke fundet' });
      }

      const uploads = parseUploadedImages(req);
      if (!uploads.length) {
        return res.status(400).json({ error: 'Ingen billeder modtaget' });
      }

      const urls = [];
      const index = products.findIndex(p => p.id === productId);
      const imageData = { ...(products[index].imageData || {}) };

      for (const file of uploads) {
        const saved = await storage.saveImage(file.buffer, productId, file.originalname);
        const url = saved.url || saved;
        const filename = saved.filename || String(url).split('/').pop();
        urls.push(url);
        if (saved.base64 && filename) {
          imageData[filename] = saved.base64;
        }
      }

      const updated = {
        ...products[index],
        images: [...(products[index].images || []), ...urls],
        image: products[index].image || urls[0],
        imageData,
        updatedAt: new Date().toISOString(),
      };
      products[index] = updated;

      if (typeof storage.writeProduct === 'function') {
        await storage.writeProduct(updated);
      } else {
        await storage.writeProducts(products);
      }

      const baseUrl = getSiteBaseUrl(req);
      const absoluteUrls = urls.map(url => normalizeProduct({ image: url }, baseUrl).image);
      res.json({ urls: absoluteUrls, product: normalizeProduct(updated, baseUrl) });
    } catch (err) {
      console.error('Billedupload fejlede:', err);
      res.status(400).json({ error: err.message || 'Upload fejlede' });
    }
  });

  if (!serveStatic || IS_NETLIFY) {
    return app;
  }

  // ---- Kun lokal server: statiske filer ----

  app.use('/admin', (req, res, next) => {
    if (req.path === '/index.html' || req.path === '/' || req.path === '/login.html') return next();
    if (req.path.endsWith('.css') || req.path.endsWith('.js')) return next();
    if (!isAuthenticated(req, SESSION_SECRET)) {
      return res.redirect('/admin/');
    }
    next();
  });

  app.use('/admin', express.static(path.join(ROOT, 'admin')));

  app.get('/admin', (_req, res) => {
    res.sendFile(path.join(ROOT, 'admin', 'index.html'));
  });

  async function serveIndex(_req, res) {
    try {
      let html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
      const products = getPublicProducts(await readAndMigrateProducts()).slice(0, 4);
      const bootstrap = `<script>window.__CAROUSEL_PRODUCTS__=${JSON.stringify(products)};</script>`;
      html = html.replace('<!-- carousel-bootstrap -->', bootstrap);
      res.type('html').send(html);
    } catch {
      res.sendFile(path.join(ROOT, 'index.html'));
    }
  }

  app.get('/', serveIndex);
  app.get('/index.html', serveIndex);
  app.use(express.static(ROOT, { index: false }));

  return app;
}

module.exports = { createApp };
