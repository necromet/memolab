import { Router } from 'express';
import { storageConfig } from '../services/storage/config';
import { dataProjectsConfig } from '../services/dataProjects/config';

const router = Router();

router.get('/status', (_req, res) => {
  const storage = storageConfig();
  const dataProjects = dataProjectsConfig();
  res.set('Cache-Control', 'no-store').json({
    storage: {
      enabled: storage.enabled,
      backend: process.env.STORAGE_BACKEND || 'local',
      maxUploadBytes: storage.maxUploadBytes,
    },
    dataProjects: {
      enabled: dataProjects.enabled,
    },
    dashboards: {
      enabled: process.env.NOTE_DASHBOARDS_ENABLED === 'true',
    },
    auth: {
      allowRegistration: process.env.MEMOLAB_ALLOW_REGISTRATION === 'true',
    },
  });
});

export default router;
