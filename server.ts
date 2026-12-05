import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { initSchema } from './server/db/database.ts';
import { seedDatabase } from './server/db/seed.ts';
import { createAdminApiRouter } from './server/routes/adminApi.ts';
import { createCoreApiRouter } from './server/routes/api.ts';
import {
  createDatabaseBackup,
  getSyncStatus,
  listDatabaseBackups,
  startBackgroundSyncWorker,
} from './server/services/syncService.ts';

async function startServer() {
  // Initialize SQLite WAL schema & seed sample restaurant data on first run
  initSchema();
  seedDatabase();

  // Ensure at least one automated startup recovery snapshot exists
  if (listDatabaseBackups().length === 0) {
    await createDatabaseBackup('startup').catch((err) => {
      console.error('Initial backup skipped:', err);
    });
  }

  // Start optional background PostgreSQL sync worker (operates offline-first if unconfigured)
  startBackgroundSyncWorker();

  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    path: '/socket.io',
    cors: { origin: false },
  });

  app.use(express.json({ limit: '2mb' }));

  // Real-time Socket.IO room subscriptions (Branch rooms, Table rooms, Print Bridge rooms)
  io.on('connection', (socket) => {
    socket.on('join:branch', (branchId: string) => {
      if (typeof branchId === 'string' && branchId.length < 64) {
        socket.join(`branch:${branchId}`);
      }
    });
    socket.on('join:table', (tableCode: string) => {
      if (typeof tableCode === 'string' && tableCode.length < 32) {
        socket.join(`table:${tableCode.toUpperCase()}`);
      }
    });
    socket.on('join:print-bridge', (branchId: string) => {
      if (typeof branchId === 'string' && branchId.length < 64) {
        socket.join(`print-bridge:${branchId}`);
      }
    });
  });

  // Health probe (never exposes secrets)
  app.get('/api/health', (_req, res) => {
    const sync = getSyncStatus(null);
    res.json({
      status: 'ok',
      service: 'MyMenuOS Local Server',
      vendor: 'ATH Innovations',
      offlineFirst: true,
      sqliteMode: sync.sqliteMode,
      cloudSyncMode: sync.syncMode,
      localNetworkUrls: sync.localNetworkUrls,
      uptime: Math.floor(process.uptime()),
    });
  });

  // Mount API routes
  app.use('/api', createCoreApiRouter(io));
  app.use('/api', createAdminApiRouter(io));

  // Mount Vite middleware in development or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`MyMenuOS Offline-First Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
