const express = require('express');
const { controller } = require('../controllers/transactions');
const { authenticateToken, authenticateAdminToken } = require('../middlewares/auth');
const { bindAuthenticatedUser } = require('../middlewares/authenticatedUser');

const router = express.Router();

/**
 * Transaction Management Routes
 * All routes require authentication
 */

// Create a new transaction
// Body: { userId, personId, transactionFunctionId?, transactionDate, type(INVEST|RETURN), itemType(MONEY|THING), amount?, itemName?, notes? }
router.post('/create', authenticateToken, bindAuthenticatedUser, controller.create);

// Create a new transaction (V2) - Supports both embedded person data and personId
// Scenario A: { userId, firstName, secondName?, business?, city?, mobile?, transactionDate, type, amount?, itemName?, notes?, is_custom, transactionFunctionId?, transactionFunctionName?, customFunction? }
// Scenario B: { userId, personId, transactionDate, type, amount?, itemName?, notes?, is_custom, transactionFunctionId?, transactionFunctionName?, customFunction? }
router.post('/create-v2', authenticateToken, bindAuthenticatedUser, controller.createV2);

// Create multiple transactions (V2 Bulk) - Accepts array of transaction objects
// Body: { transactions: Array of transaction objects (same structure as create-v2) }
router.post('/create-v2-bulk', authenticateToken, bindAuthenticatedUser, controller.createV2Bulk);

// Get all transactions with filters
// Body: { userId, personId?, transactionFunctionId?, type?, startDate?, endDate?, limit, offset }
router.post('/list', authenticateToken, bindAuthenticatedUser, controller.list);

// Get transaction details
// Body: { transactionId }
router.post('/detail', authenticateToken, bindAuthenticatedUser, controller.detail);

// Update transaction
// Body: { transactionId, transactionDate, type, amount?, itemName?, notes?, isCustom?, customFunction? }
router.post('/update', authenticateToken, bindAuthenticatedUser, controller.update);

// Delete transaction (soft delete)
// Body: { transactionId }
router.post('/delete', authenticateToken, bindAuthenticatedUser, controller.delete);

// Get transaction statistics
// Body: { userId, personId?, transactionFunctionId?, startDate?, endDate? }
router.post('/stats', authenticateToken, bindAuthenticatedUser, controller.getStats);

// Get all transactions for a person
// Params: personId (UUID) | Body: { userId, limit?, offset? }
router.post('/person/:personId', authenticateToken, bindAuthenticatedUser, controller.getByPerson);


/// ADMIN ROUTES

// Admin: Get all transactions across users with filters
// Body: { search?, userId?, personId?, transactionFunctionId?, type?, startDate?, endDate?, limit, offset }
router.post('/admin/list', authenticateAdminToken, controller.adminList);

// Admin: Soft-delete a single transaction
// Body: { transactionId }
router.post('/admin/delete', authenticateAdminToken, controller.adminDelete);

// Admin: Soft-delete multiple transactions
// Body: { transactionIds: string[] }
router.post('/admin/delete-bulk', authenticateAdminToken, controller.adminDeleteBulk);

module.exports = router;
