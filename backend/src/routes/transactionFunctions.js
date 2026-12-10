const express = require('express');
const { controller } = require('../controllers/transactionFunctions');
const { authenticateToken, authenticateAdminToken } = require('../middlewares/auth');
const { bindAuthenticatedUser } = require('../middlewares/authenticatedUser');

const router = express.Router();

/**
 * Transaction Functions Management Routes
 * These are event/function records that transactions can be linked to
 * All routes require authentication
 */

// Create a new transaction function
// Body: { userId, functionName, functionDate?, location?, notes?, imageUrl? }
router.post('/create', authenticateToken, bindAuthenticatedUser, controller.create);

// Get all transaction functions
// Body: { userId, startDate?, endDate?, limit, offset }
router.post('/list', authenticateToken, bindAuthenticatedUser, controller.list);

// Get function details with transaction statistics
// Body: { functionId }
router.post('/detail', authenticateToken, bindAuthenticatedUser, controller.detail);

// load id/name dropdown lists
// Body: { userId }
router.post('/dropdown', authenticateToken, bindAuthenticatedUser, controller.dropdown);

// Update transaction function
// Body: { functionId, functionName, functionDate?, location?, notes?, imageUrl? }
router.post('/update', authenticateToken, bindAuthenticatedUser, controller.update);

// Delete transaction function (soft delete)
// Body: { functionId }
router.post('/delete', authenticateToken, bindAuthenticatedUser, controller.delete);


// ADMIN ROUTES

// Admin: Get all transaction functions across users with filters
// Body: { search?, userId?}
router.post('/admin/list', authenticateAdminToken, controller.adminList);


module.exports = router;
