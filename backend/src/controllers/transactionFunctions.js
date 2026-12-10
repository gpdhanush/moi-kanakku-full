const Model = require('../models/transactionFunctions');
const DefaultModel = require('../models/moiDefaultFunctions');
const User = require('../models/user');
const logger = require('../config/logger');
const { validateUuid, validateUuidFields, sendUuidError } = require('../helpers/idParams');
const { recordAuditLog } = require('../helpers/auditLog');

exports.controller = {
    /**
     * Create transaction function
     * Body: { userId, functionName, functionDate?, location?, notes?, imageUrl? }
     */
    create: async (req, res) => {
        try {
            const { functionName, functionDate, location, notes, imageUrl } = req.body;
            const userId = req.authenticatedUserId;

            if (!userId || !functionName) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Required fields are missing." }
                });
            }

            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Specified user not found!" }
                });
            }

            const payload = {
                userId,
                functionName,
                functionDate: functionDate || null,
                location: location || null,
                notes: notes || null,
                imageUrl: imageUrl || null
            };

            const result = await Model.create(payload);

            recordAuditLog({
                userId,
                action: 'FUNCTION_CREATE',
                entityType: 'function',
                entityId: result.insertId,
                summary: `Function created: ${functionName}`,
                metadata: { location: location || null },
                req,
            });

            return res.status(201).json({
                responseType: "S",
                responseValue: {
                    message: "Event created successfully.",
                    functionId: result.insertId
                }
            });
        } catch (error) {
            logger.error('Error creating transaction function:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Get all transaction functions
     * Body: { userId, startDate?, endDate?, limit, offset }
     */
    list: async (req, res) => {
        try {
            const { startDate, endDate, limit = 100, offset = 0 } = req.body;
            const userId = req.authenticatedUserId;

            if (!userId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "User ID is required!" }
                });
            }

            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Specified user not found!" }
                });
            }

            const filters = {
                startDate: startDate || null,
                endDate: endDate || null,
                limit: Math.min(parseInt(limit), 500),
                offset: parseInt(offset)
            };

            const functions = await Model.readAll(userId, filters);
            if (functions.length == 0) {
                return res.status(404).json({ 
                    responseType: "F", 
                    responseValue: { message: 'No details found.' } 
                });
            }
            return res.status(200).json({
                responseType: "S",
                count: functions.length,
                responseValue: functions
            });
        } catch (error) {
            logger.error('Error fetching transaction functions:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Load id/name lists for use in dropdowns: transaction functions + default functions
     * Body: { userId }
     */
    dropdown: async (req, res) => {
        try {
            const userId = req.authenticatedUserId;
            if (!userId) {
                return res.status(400).json({ responseType: "F", responseValue: { message: "userId required" } });
            }
            const idCheck = validateUuid(userId, 'userId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({ responseType: "F", responseValue: { message: "User not found" } });
            }

            const txFuncs = await Model.readAll(userId, { limit: 500, offset: 0 });
            const defaultFuncs = await DefaultModel.readAll();

            const txList = txFuncs.map(f => ({ id: f.id, name: f.functionName, source: 'personal' }));
            const defList = defaultFuncs.map(f => ({ id: f.id, name: f.name, source: 'default' }));

            defList.push({ id: null, name: 'Others', source: 'custom' });

            return res.status(200).json({
                responseType: "S",
                responseValue: { transactionFunctions: txList, defaultFunctions: defList }
            });
        } catch (error) {
            logger.error('Error loading dropdown lists:', error);
            return res.status(500).json({ responseType: "F", responseValue: { message: error.toString() } });
        }
    },

    /**
     * Get function details with stats
     * Body: { functionId }
     */
    detail: async (req, res) => {
        try {
            const { functionId } = req.body;
            const userId = req.authenticatedUserId;

            if (!functionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Event ID is required!" }
                });
            }

            const idCheck = validateUuid(functionId, 'functionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const func = await Model.getFunctionWithStats(functionId, userId);

            if (!func) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Event not found!" }
                });
            }

            return res.status(200).json({
                responseType: "S",
                responseValue: func
            });
        } catch (error) {
            logger.error('Error fetching function detail:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Update transaction function
     * Body: { functionId, functionName, functionDate?, location?, notes?, imageUrl? }
     */
    update: async (req, res) => {
        try {
            const { functionId, functionName, functionDate, location, notes, imageUrl } = req.body;
            const userId = req.authenticatedUserId;

            if (!functionId || !functionName) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Required fields are missing." }
                });
            }

            const idCheck = validateUuid(functionId, 'functionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify function exists
            const func = await Model.readByIdForUser(functionId, userId);
            if (!func) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Event not found!" }
                });
            }

            const payload = {
                functionName,
                functionDate: functionDate || null,
                location: location || null,
                notes: notes || null,
                imageUrl: imageUrl || null
            };

            const success = await Model.update(functionId, payload, userId);

            if (success) {
                recordAuditLog({
                    userId: func.user_id || func.userId || req.user?.userId,
                    action: 'FUNCTION_UPDATE',
                    entityType: 'function',
                    entityId: functionId,
                    summary: `Function updated: ${functionName}`,
                    req,
                });
                return res.status(200).json({
                    responseType: "S",
                    responseValue: { message: "Event updated successfully." }
                });
            } else {
                return res.status(500).json({
                    responseType: "F",
                    responseValue: { message: "Failed to update event!" }
                });
            }
        } catch (error) {
            logger.error('Error updating transaction function:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Delete transaction function (soft delete)
     * Body: { functionId }
     */
    delete: async (req, res) => {
        try {
            const { functionId } = req.body;
            const userId = req.authenticatedUserId;

            if (!functionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Event ID is required!" }
                });
            }

            const idCheck = validateUuid(functionId, 'functionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify function exists
            const func = await Model.readByIdForUser(functionId, userId);
            if (!func) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Event not found!" }
                });
            }

            const success = await Model.delete(functionId, userId);

            if (success) {
                recordAuditLog({
                    userId: func.user_id || func.userId || req.user?.userId,
                    action: 'FUNCTION_DELETE',
                    entityType: 'function',
                    entityId: functionId,
                    summary: `Function deleted: ${func.function_name || func.functionName || functionId}`,
                    req,
                });
                return res.status(200).json({
                    responseType: "S",
                    responseValue: { message: "Event deleted successfully." }
                });
            } else {
                return res.status(500).json({
                    responseType: "F",
                    responseValue: { message: "Failed to delete event!" }
                });
            }
        } catch (error) {
            logger.error('Error deleting transaction function:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Admin: get all transaction functions across users
     * Body: { search?, userId? }
     */
    adminList: async (req, res) => {
        try {
            const search = req.body.search ? String(req.body.search).trim() : null;
            const userId = req.body.userId ? String(req.body.userId).trim() : null;
            const page = req.body.page;
            const limit = req.body.limit;

            if (userId) {
                const idCheck = validateUuid(userId, 'userId');
                if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            }

            const pageNum = Math.max(1, parseInt(page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
            const offset = (pageNum - 1) * pageSize;

            const { rows, total } = await Model.readAllForAdmin({
                search: search || null,
                userId: userId || null,
                limit: pageSize,
                offset,
            });
            const hasMore = offset + rows.length < total;

            return res.status(200).json({
                responseType: "S",
                count: total,
                page: pageNum,
                limit: pageSize,
                hasMore,
                responseValue: rows
            });
        } catch (error) {
            logger.error('Error fetching admin transaction function list:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    }
};
