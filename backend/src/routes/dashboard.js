const express = require('express');
const { controller } = require('../controllers/dashboardController');
const { authenticateAdminToken } = require('../middlewares/auth');

const router = express.Router();

// Get dashboard statistics
// GET /dashboard
router.get('/', authenticateAdminToken, controller.getDashboard);

// Get detailed dashboard statistics with trends and metrics
// GET /dashboard/detailed
router.get('/detailed', authenticateAdminToken, controller.getDashboardDetailed);

// Get user growth, activity, and city analytics
router.get('/analytics', authenticateAdminToken, controller.getDashboardAnalytics);

module.exports = router;
