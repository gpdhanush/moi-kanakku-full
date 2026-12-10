const express = require('express');
const { controller } = require('../controllers/moiPersons');
const { authenticateToken, authenticateAdminToken } = require('../middlewares/auth');
const { bindAuthenticatedUser } = require('../middlewares/authenticatedUser');

const router = express.Router();

// Get list of persons with optional search
router.post('/list', authenticateToken, bindAuthenticatedUser, controller.list);

// Get person details for current user (for header)
router.post('/details', authenticateToken, bindAuthenticatedUser, controller.getPersonDetails);

// Create new person
router.post('/create', authenticateToken, bindAuthenticatedUser, controller.create);

// Update person
router.put('/update', authenticateToken, bindAuthenticatedUser, controller.update);

// ADMIN ROUTES
// Get all persons (admin)
router.get('/admin/all', authenticateAdminToken, controller.adminList);

// Get person details by ID (admin)
router.get('/admin/details/:id', authenticateAdminToken, controller.adminGetById);

router.get("/admin/:id", authenticateAdminToken, controller.adminGetByUserId);

// Update person (admin)
router.put('/admin/update', authenticateAdminToken, controller.adminUpdate);

// Delete person (admin)
router.delete('/admin/:id', authenticateAdminToken, controller.adminDelete);

// Get single person by ID
router.get('/:id', authenticateToken, bindAuthenticatedUser, controller.getById);

// Delete person
router.delete('/:id', authenticateToken, bindAuthenticatedUser, controller.delete);

module.exports = router;
