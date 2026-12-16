import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getDb } from './src/server/db.ts';
import authRoutes from './src/server/routes/auth.ts';
import dashboardRoutes from './src/server/routes/dashboard.ts';
import inventoryRoutes from './src/server/routes/inventory.ts';
import billingRoutes from './src/server/routes/billing.ts';
import employeesRoutes from './src/server/routes/employees.ts';
import customersRoutes from './src/server/routes/customers.ts';
import purchasesRoutes from './src/server/routes/purchases.ts';
import expensesRoutes from './src/server/routes/expenses.ts';
import financeRoutes from './src/server/routes/finance.ts';
import settingsRoutes from './src/server/routes/settings.ts';
import adminRoutes from './src/server/routes/admin.ts';

async function startServer() {
  // Initialize SQLite schema on boot
  getDb();

  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'smartstock' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/invoices', billingRoutes);
  app.use('/api/employees', employeesRoutes);
  app.use('/api/customers', customersRoutes);
  app.use('/api', purchasesRoutes);
  app.use('/api/expenses', expensesRoutes);
  app.use('/api', financeRoutes);
  app.use('/api', settingsRoutes);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SmartStock server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SmartStock server:', err);
  process.exit(1);
});
