import express from 'express';
import { api } from './routes/api.ts';

export const app = express();
app.use(express.json());
app.get('/health', (_req, res) => { res.json({ ok: true }); });
app.use('/api', api);
app.use((err: Error & { code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 500).json({ error: err.message });
});
