const express = require('express');
const { controller } = require('../controllers/defaults');
const { authenticateToken } = require('../middlewares/auth'); // Middleware for token validation
const { bindAuthenticatedUser } = require('../middlewares/authenticatedUser');

const router = express.Router();

router.post('/total-amount', authenticateToken, bindAuthenticatedUser, controller.totalAmount);

module.exports = router;
