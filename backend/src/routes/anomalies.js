const express = require('express');
const { z } = require('zod');
const { updateAnomalyStatus, listAnomalies, notifyAnomalyRecipients } = require('../services/anomalyService');
const { requireRole } = require('../middleware/requireUser');

const router = express.Router();

const StatusUpdateSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED']),
  note: z.string().max(4000).optional().nullable(),
  notify: z.boolean().optional(),
});

const NotifySchema = z.object({
  note: z.string().max(4000).optional().nullable(),
});

// GET /api/v1/anomalies/events
router.get('/events', async (req, res, next) => {
  try {
    const events = await listAnomalies();
    res.json(events);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/v1/anomalies/:anomaly_id/status
router.patch('/:anomaly_id/status', requireRole('ADMIN', 'MANAGER', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = StatusUpdateSchema.parse(req.body);
    const result = await updateAnomalyStatus(req.params.anomaly_id, body.status, body.note, {
      actor: req.user?.email || req.user?.role || 'operator',
      notify: Boolean(body.notify),
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/v1/anomalies/:anomaly_id/notify
router.post('/:anomaly_id/notify', requireRole('ADMIN', 'MANAGER', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = NotifySchema.parse(req.body || {});
    const result = await notifyAnomalyRecipients(req.params.anomaly_id, {
      actor: req.user?.email || req.user?.role || 'operator',
      note: body.note ?? null,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
