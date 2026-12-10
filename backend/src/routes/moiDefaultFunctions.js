const express = require('express');
const { controller } = require('../controllers/moiDefaultFunctions');
const { authenticateToken, authenticateAdminToken } = require('../middlewares/auth');
const { bindAuthenticatedUser } = require('../middlewares/authenticatedUser');

const router = express.Router();

/**
 * Global default function management
 * all routes require a valid token
 */

// dropdown: return global defaults + user's transaction functions
router.post('/dropdown', authenticateToken, bindAuthenticatedUser, controller.dropdown);
// list all global defaults
router.post('/list', authenticateToken, controller.list);
// get one by id
router.get('/:id', authenticateToken, controller.getById);
// create new default function
router.post('/create', authenticateAdminToken, controller.create);
// update default function
router.post('/update', authenticateAdminToken, controller.update);
// soft delete
router.post('/delete', authenticateAdminToken, controller.delete);

module.exports = router;
