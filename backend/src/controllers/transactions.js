const Model = require('../models/transactions');
const PersonModel = require('../models/moiPersons');
const FunctionModel = require('../models/transactionFunctions');
const DefaultModel = require('../models/moiDefaultFunctions');
const User = require('../models/user');
const logger = require('../config/logger');
const { validateUuid, validateUuidFields, sendUuidError } = require('../helpers/idParams');
const cache = require('../utils/cache');
const { recordAuditLog } = require('../helpers/auditLog');

function clearTransactionCaches(userId) {
    if (userId) {
        cache.del(`user:totalAmount:${userId}`);
    }
    cache.del('dashboard:stats');
    cache.del('dashboard:detailed');
}

async function resolveTransactionFunction({
    functionSource,
    transactionFunctionId,
    defaultFunctionId,
    userId,
}) {
    if (functionSource === 'default' && defaultFunctionId && !transactionFunctionId) {
        const func = await DefaultModel.readById(defaultFunctionId);
        if (!func) return { error: 'This event was not found.' };
        return { defaultFunctionId, name: func.name, functionSource };
    }

    if (functionSource === 'personal' && transactionFunctionId && !defaultFunctionId) {
        const func = await FunctionModel.readByIdForUser(transactionFunctionId, userId);
        if (!func) return { error: 'This event was not found or does not belong to you.' };
        return {
            transactionFunctionId,
            name: func.functionName,
            functionSource,
        };
    }

    if (!functionSource && !transactionFunctionId && !defaultFunctionId) {
        return { transactionFunctionId: null, defaultFunctionId: null, name: null, functionSource: null };
    }

    return { error: 'A valid function source and matching function ID are required.' };
}

exports.controller = {
    /**
     * Create a new transaction
     * Body: { userId, personId, transactionFunctionId?, transactionDate, type, itemType, amount?, itemName?, notes? }
     * type: INVEST | RETURN
     * itemType: MONEY | THING
     */
    create: async (req, res) => {
        try {
            const {
                personId,
                transactionFunctionId,
                defaultFunctionId,
                functionSource,
                transactionDate,
                type,
                itemType,
                amount,
                itemName,
                notes
            } = req.body;
            const userId = req.authenticatedUserId;

            // Validate required fields
            if (!userId || !personId || !transactionDate || !type || !itemType) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Required fields are missing." }
                });
            }

            const idCheck = validateUuidFields({ userId, personId, transactionFunctionId, defaultFunctionId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Validate type
            if (!['INVEST', 'RETURN'].includes(type)) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Type must be INVEST or RETURN." }
                });
            }

            // Validate itemType
            if (!['MONEY', 'THING'].includes(itemType)) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Item type must be MONEY or THING." }
                });
            }

            // For MONEY type, amount is required
            if (itemType === 'MONEY' && (!amount || amount <= 0)) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Amount is required for money." }
                });
            }

            // For THING type, itemName is required
            if (itemType === 'THING' && !itemName) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Item name is required for thing." }
                });
            }

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Specified user not found!" }
                });
            }

            // Verify person exists and belongs to user
            const person = await PersonModel.readByIdForUser(personId, userId);
            if (!person) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "This person was not found or does not belong to you." }
                });
            }

            if (type === 'INVEST' && !transactionFunctionId && !defaultFunctionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "A function is required for INVEST type." }
                });
            }

            let resolvedFunctionName = null;
            if (transactionFunctionId || defaultFunctionId || functionSource) {
                const resolved = await resolveTransactionFunction({
                    functionSource,
                    transactionFunctionId,
                    defaultFunctionId,
                    userId,
                });
                if (resolved.error) {
                    return res.status(404).json({
                        responseType: "F",
                        responseValue: { message: resolved.error }
                    });
                }
                resolvedFunctionName = resolved.name;
            }

            const payload = {
                userId,
                personId,
                transactionFunctionId: transactionFunctionId || null,
                defaultFunctionId: defaultFunctionId || null,
                transactionFunctionName: resolvedFunctionName,
                transactionDate,
                type,
                itemType,
                amount: amount ?? null,
                itemName: itemType === 'THING' ? itemName : null,
                notes: notes || null
            };

            const result = await Model.create(payload);
            clearTransactionCaches(userId);

            recordAuditLog({
                userId,
                action: 'TRANSACTION_CREATE',
                entityType: 'transaction',
                entityId: result.insertId,
                summary: `Transaction created (${type})`,
                metadata: {
                    type,
                    itemType,
                    amount: amount ?? null,
                    personId,
                },
                req,
            });

            return res.status(201).json({
                responseType: "S",
                responseValue: {
                    message: "Created successfully.",
                    transactionId: result.insertId
                }
            });
        } catch (error) {
            logger.error('Error creating transaction:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Create a new transaction (V2) - Supports both embedded person data and personId
     * Scenario A - With person details: { userId, firstName, secondName?, business?, city?, mobile?, transactionDate, type, amount?, itemName?, notes?, is_custom, transactionFunctionId?, transactionFunctionName?, customFunction? }
     * Scenario B - With personId: { userId, personId, transactionDate, type, amount?, itemName?, notes?, is_custom, transactionFunctionId?, transactionFunctionName?, customFunction? }
     * type: INVEST | RETURN
     */
    createV2: async (req, res) => {
        try {
            const {
                personId,
                firstName,
                secondName,
                business,
                city,
                mobile,
                transactionDate,
                type,
                amount,
                itemName,
                notes,
                isCustom,
                is_custom,
                transactionFunctionId,
                defaultFunctionId,
                functionSource,
                customFunction
            } = req.body;
            const userId = req.authenticatedUserId;

            // Normalize is_custom parameter (accept both camelCase and snake_case)
            const finalIsCustom = isCustom !== undefined ? isCustom : (is_custom !== undefined ? is_custom : false);

            // Validate required fields
            if (!userId || !transactionDate || !type) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "userId, transactionDate, type are required." }
                });
            }

            const idCheck = validateUuidFields({ userId, personId, transactionFunctionId, defaultFunctionId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Validate type
            if (!['INVEST', 'RETURN'].includes(type)) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Type must be INVEST or RETURN." }
                });
            }

            if (type === 'INVEST' && !transactionFunctionId && !defaultFunctionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "A function is required for INVEST type." }
                });
            }

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "User not found!" }
                });
            }

            let finalPersonId = null;

            // Scenario A: Handle embedded person data
            if (firstName) {
                // Check for duplicate person
                const duplicate = await PersonModel.findDuplicate(userId, firstName, secondName, business, city, mobile);
                if (duplicate) {
                    finalPersonId = duplicate.id || duplicate.mp_id;
                } else {
                    // Create new person
                    const personData = {
                        userId,
                        firstName,
                        secondName: secondName || null,
                        business: business || null,
                        city: city || null,
                        mobile: mobile || null
                    };
                    const personResult = await PersonModel.create(personData);
                    finalPersonId = personResult.insertId;
                }
            } else if (personId) {
                // Scenario B: Use provided personId
                const person = await PersonModel.readByIdForUser(personId, userId);
                if (!person) {
                    return res.status(404).json({
                        responseType: "F",
                        responseValue: { message: "Person not found or does not belong to user." }
                    });
                }
                finalPersonId = personId;
            } else {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Either personId or firstName is required." }
                });
            }

            // Validate function (optional but if provided, must be valid)
            // Can be either a default function or a user's transaction function
            let finalFunctionId = null;
            let finalDefaultFunctionId = null;
            let finalFunctionName = null;

            if (transactionFunctionId || defaultFunctionId || functionSource) {
                const resolved = await resolveTransactionFunction({
                    functionSource,
                    transactionFunctionId,
                    defaultFunctionId,
                    userId,
                });
                if (resolved.error) {
                    return res.status(404).json({
                        responseType: "F",
                        responseValue: { message: resolved.error }
                    });
                }
                finalFunctionId = resolved.transactionFunctionId || null;
                finalDefaultFunctionId = resolved.defaultFunctionId || null;
                finalFunctionName = resolved.name;
            }

            const payload = {
                userId,
                personId: finalPersonId,
                transactionFunctionId: finalFunctionId,
                defaultFunctionId: finalDefaultFunctionId,
                transactionFunctionName: finalFunctionName,
                transactionDate,
                type,
                amount: amount ?? null,
                itemName: itemName || null,
                notes: notes || null,
                isCustom: finalIsCustom ? 1 : 0,
                customFunction: customFunction || null
            };

            const result = await Model.create(payload);

            // Fetch full transaction details to return
            const transaction = await Model.readById(result.insertId, userId);
            clearTransactionCaches(userId);

            recordAuditLog({
                userId,
                action: 'TRANSACTION_CREATE',
                entityType: 'transaction',
                entityId: result.insertId,
                summary: `Transaction created (${type})`,
                metadata: {
                    type,
                    amount: amount ?? null,
                    personId: finalPersonId || personId || null,
                },
                req,
            });

            return res.status(201).json({
                responseType: "S",
                responseValue: {
                    message: "Transaction created successfully.",
                    transaction: transaction
                }
            });
        } catch (error) {
            logger.error('Error creating transaction (V2):', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Create multiple transactions (V2 Bulk)
     * Body: { transactions: Array of transaction objects }
     * Each transaction object: { userId, personId?, firstName?, secondName?, business?, city?, mobile?, transactionDate, type, amount?, itemName?, notes?, isCustom?, transactionFunctionId?, transactionFunctionName?, customFunction? }
     */
    createV2Bulk: async (req, res) => {
        try {
            const { transactions } = req.body;
            const authenticatedUserId = req.authenticatedUserId;

            if (!Array.isArray(transactions) || transactions.length === 0) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "transactions must be a non-empty array." }
                });
            }

            const results = [];
            const errors = [];

            // In-request caching maps to prevent N+1 DB queries across batch items
            const userCache = new Map();
            const personCache = new Map();
            const functionCache = new Map();

            for (let i = 0; i < transactions.length; i++) {
                const transactionData = transactions[i];
                try {
                    const {
                        personId,
                        firstName,
                        secondName,
                        business,
                        city,
                        mobile,
                        transactionDate,
                        type,
                        amount,
                        itemName,
                        notes,
                        isCustom,
                        is_custom,
                        transactionFunctionId,
                        defaultFunctionId,
                        functionSource,
                        customFunction
                    } = transactionData;
                    const userId = authenticatedUserId;

                    // Normalize is_custom parameter (accept both camelCase and snake_case)
                    const finalIsCustom = isCustom !== undefined ? isCustom : (is_custom !== undefined ? is_custom : false);

                    // Validate required fields
                    if (!userId || !transactionDate || !type) {
                        errors.push({ index: i, error: "userId, transactionDate, type are required." });
                        continue;
                    }

                    const rowIdCheck = validateUuidFields({
                        userId,
                        personId,
                        transactionFunctionId,
                        defaultFunctionId,
                    });
                    if (!rowIdCheck.ok) {
                        errors.push({ index: i, error: rowIdCheck.message });
                        continue;
                    }

                    // Validate type
                    if (!['INVEST', 'RETURN'].includes(type)) {
                        errors.push({ index: i, error: "Type must be INVEST or RETURN." });
                        continue;
                    }

                    if (type === 'INVEST' && !transactionFunctionId && !defaultFunctionId) {
                        errors.push({ index: i, error: "A function is required for INVEST type." });
                        continue;
                    }

                    // Verify user exists (cached within batch request)
                    let user = userCache.get(userId);
                    if (user === undefined) {
                        user = await User.findById(userId);
                        userCache.set(userId, user || null);
                    }
                    if (!user) {
                        errors.push({ index: i, error: "User not found!" });
                        continue;
                    }

                    let finalPersonId = null;
                    let personDetails = null;

                    // Scenario A: Handle embedded person data
                    if (firstName) {
                        const duplicateKey = `${userId}:${firstName}:${secondName || ''}:${business || ''}:${city || ''}:${mobile || ''}`;
                        let duplicate = personCache.get(duplicateKey);
                        if (duplicate === undefined) {
                            duplicate = await PersonModel.findDuplicate(userId, firstName, secondName, business, city, mobile);
                            if (duplicate) personCache.set(duplicateKey, duplicate);
                        }

                        if (duplicate) {
                            finalPersonId = duplicate.id || duplicate.mp_id;
                            personDetails = duplicate;
                        } else {
                            // Create new person
                            const personData = {
                                userId,
                                firstName,
                                secondName: secondName || null,
                                business: business || null,
                                city: city || null,
                                mobile: mobile || null
                            };
                            const personResult = await PersonModel.create(personData);
                            finalPersonId = personResult.insertId;
                            personDetails = {
                                id: finalPersonId,
                                firstName,
                                lastName: secondName || null,
                                mobile: mobile || null,
                                city: city || null,
                                occupation: business || null
                            };
                            personCache.set(duplicateKey, personDetails);
                        }
                    } else if (personId) {
                        // Scenario B: Use provided personId
                        let person = personCache.get(personId);
                        if (person === undefined) {
                            person = await PersonModel.readByIdForUser(personId, userId);
                            personCache.set(personId, person || null);
                        }
                        if (!person) {
                            errors.push({ index: i, error: "Person not found or does not belong to user." });
                            continue;
                        }
                        finalPersonId = personId;
                        personDetails = person;
                    } else {
                        errors.push({ index: i, error: "Either personId or firstName is required." });
                        continue;
                    }

                    // Validate function (optional but if provided, must be valid)
                    let finalFunctionId = null;
                    let finalDefaultFunctionId = null;
                    let finalFunctionName = null;

                    if (transactionFunctionId || defaultFunctionId || functionSource) {
                        const funcKey = `${functionSource}:${transactionFunctionId || ''}:${defaultFunctionId || ''}:${userId}`;
                        let resolved = functionCache.get(funcKey);
                        if (!resolved) {
                            resolved = await resolveTransactionFunction({
                                functionSource,
                                transactionFunctionId,
                                defaultFunctionId,
                                userId,
                            });
                            functionCache.set(funcKey, resolved);
                        }
                        if (resolved.error) {
                            errors.push({ index: i, error: resolved.error });
                            continue;
                        }
                        finalFunctionId = resolved.transactionFunctionId || null;
                        finalDefaultFunctionId = resolved.defaultFunctionId || null;
                        finalFunctionName = resolved.name;
                    }

                    const payload = {
                        userId,
                        personId: finalPersonId,
                        transactionFunctionId: finalFunctionId,
                        defaultFunctionId: finalDefaultFunctionId,
                        transactionFunctionName: finalFunctionName,
                        transactionDate,
                        type,
                        amount: amount ?? null,
                        itemName: itemName || null,
                        notes: notes || null,
                        isCustom: finalIsCustom ? 1 : 0,
                        customFunction: customFunction || null
                    };

                    const result = await Model.create(payload);
                    const createdId = result.insertId;

                    // Build returned transaction structure locally to eliminate post-insert readById DB round trip
                    const transaction = {
                        id: createdId,
                        userId,
                        personId: finalPersonId,
                        transactionFunctionId: finalFunctionId,
                        defaultFunctionId: finalDefaultFunctionId,
                        functionSource,
                        transactionFunctionName: finalFunctionName,
                        transactionDate,
                        type,
                        amount: amount ?? null,
                        itemName: itemName || null,
                        notes: notes || null,
                        isCustom: Boolean(finalIsCustom),
                        customFunction: customFunction || null,
                        person: personDetails ? {
                            firstName: personDetails.first_name || personDetails.firstName || null,
                            lastName: personDetails.last_name || personDetails.lastName || null,
                            mobile: personDetails.mobile || null,
                            city: personDetails.city || null,
                            occupation: personDetails.occupation || personDetails.business || null
                        } : null,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    };

                    results.push({
                        index: i,
                        transaction: transaction
                    });

                } catch (error) {
                    logger.error(`Error creating transaction at index ${i}:`, error);
                    errors.push({ index: i, error: error.toString() });
                }
            }

            clearTransactionCaches(authenticatedUserId);

            if (results.length > 0 && authenticatedUserId) {
                recordAuditLog({
                    userId: authenticatedUserId,
                    action: 'TRANSACTION_CREATE',
                    entityType: 'transaction',
                    entityId: null,
                    summary: `Bulk transactions created: ${results.length}`,
                    metadata: {
                        created: results.length,
                        errors: errors.length,
                        total: transactions.length,
                    },
                    req,
                });
            }

            return res.status(201).json({
                responseType: "S",
                responseValue: {
                    message: `Processed ${transactions.length} transactions. Created: ${results.length}, Errors: ${errors.length}`,
                    results: results,
                    errors: errors
                }
            });
        } catch (error) {
            logger.error('Error creating transactions (V2 Bulk):', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Get all transactions with filters + pagination
     * Body: { userId, personId?, transactionFunctionId?, type?, startDate?, endDate?, search?, page?, limit? }
     */
    list: async (req, res) => {
        try {
            const {
                personId,
                transactionFunctionId,
                defaultFunctionId,
                functionSource,
                type,
                startDate,
                endDate,
                search,
                page,
                limit,
            } = req.body;
            const userId = req.authenticatedUserId;

            if (!userId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "User ID is required!" }
                });
            }

            const idCheck = validateUuidFields({ userId, personId, transactionFunctionId, defaultFunctionId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Specified user not found!" }
                });
            }

            const pageNum = Math.max(1, parseInt(page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
            const offset = (pageNum - 1) * pageSize;

            const filters = {
                personId: personId || null,
                transactionFunctionId: transactionFunctionId || null,
                defaultFunctionId: defaultFunctionId || null,
                functionSource: functionSource || null,
                type: type || null,
                startDate: startDate || null,
                endDate: endDate || null,
                search: typeof search === 'string' ? search : null,
                limit: pageSize,
                offset,
            };

            const { rows, total } = await Model.readAll(userId, filters);
            const hasMore = offset + rows.length < total;

            return res.status(200).json({
                responseType: "S",
                count: total,
                page: pageNum,
                limit: pageSize,
                hasMore,
                responseValue: rows,
            });
        } catch (error) {
            logger.error('Error fetching transactions:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Get single transaction details
     * Body: { transactionId }
     */
    detail: async (req, res) => {
        try {
            const { transactionId } = req.body;

            if (!transactionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Transaction ID is required!" }
                });
            }

            const idCheck = validateUuid(transactionId, 'transactionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const transaction = await Model.readById(transactionId, req.authenticatedUserId);

            if (!transaction) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Transaction not found!" }
                });
            }

            return res.status(200).json({
                responseType: "S",
                responseValue: transaction
            });
        } catch (error) {
            logger.error('Error fetching transaction detail:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Update transaction
     * Body: { transactionId, transactionDate, type, itemType, amount?, itemName?, notes? }
     */
    update: async (req, res) => {
        try {
            const { transactionId, firstName, secondName, business, city, mobile,
                    transactionDate, type, amount, itemName, notes, isCustom, is_custom, customFunction,
                    transactionFunctionId, defaultFunctionId, functionSource } = req.body;
            const userId = req.authenticatedUserId;

            // Normalize is_custom parameter (accept both camelCase and snake_case)
            const finalIsCustom = isCustom !== undefined ? isCustom : (is_custom !== undefined ? is_custom : 0);

            // Validate required fields
            if (!transactionId || !transactionDate || !type) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Required fields missing: transactionId, transactionDate, type." }
                });
            }

            const idCheck = validateUuidFields({ userId, transactionId, transactionFunctionId, defaultFunctionId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify transaction exists
            const transaction = await Model.readById(transactionId, userId);
            if (!transaction) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Transaction not found!" }
                });
            }

            // Validate type
            if (!['INVEST', 'RETURN'].includes(type)) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Type must be INVEST or RETURN." }
                });
            }

            if (type === 'INVEST' && !transactionFunctionId && !defaultFunctionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "A function is required for INVEST type." }
                });
            }

            // Update person info if provided (optional)
            if (firstName && userId) {
                const personToUpdate = await PersonModel.readByIdForUser(transaction.personId, userId);
                if (personToUpdate) {
                    const personPayload = {
                        id: transaction.personId,
                        firstName,
                        secondName: secondName || null,
                        business: business || null,
                        city: city || null,
                        mobile: mobile || null
                    };
                    await PersonModel.update(personPayload, userId);
                }
            }

            // Determine final function id/name similar to createV2
            let finalFunctionId = null;
            let finalDefaultFunctionId = null;
            let finalFunctionName = null;
            if (transactionFunctionId || defaultFunctionId || functionSource) {
                const resolved = await resolveTransactionFunction({
                    functionSource,
                    transactionFunctionId,
                    defaultFunctionId,
                    userId,
                });
                if (resolved.error) {
                    return res.status(404).json({
                        responseType: "F",
                        responseValue: { message: resolved.error }
                    });
                }
                finalFunctionId = resolved.transactionFunctionId || null;
                finalDefaultFunctionId = resolved.defaultFunctionId || null;
                finalFunctionName = resolved.name;
            }

            const payload = {
                transactionDate,
                type,
                amount: amount ?? null,
                itemName: itemName || null,
                notes: notes || null,
                transactionFunctionId: finalFunctionId,
                defaultFunctionId: finalDefaultFunctionId,
                transactionFunctionName: finalFunctionName,
                isCustom: finalIsCustom ? 1 : 0,
                customFunction: customFunction || null
            };

            const success = await Model.update(transactionId, userId, payload);

            if (success) {
                // Fetch full transaction details to return
                const updatedTransaction = await Model.readById(transactionId, userId);
                recordAuditLog({
                    userId: transaction.user_id || transaction.userId || req.user?.userId,
                    action: 'TRANSACTION_UPDATE',
                    entityType: 'transaction',
                    entityId: transactionId,
                    summary: `Transaction updated (${type || transaction.type || 'N/A'})`,
                    metadata: { type: type || transaction.type || null, amount: amount ?? null },
                    req,
                });
                return res.status(200).json({
                    responseType: "S",
                    responseValue: {
                        message: "Transaction updated successfully.",
                        transaction: updatedTransaction
                    }
                });
            } else {
                return res.status(500).json({
                    responseType: "F",
                    responseValue: { message: "Failed to update transaction!" }
                });
            }
        } catch (error) {
            logger.error('Error updating transaction:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Delete transaction (soft delete)
     * Body: { transactionId }
     */
    delete: async (req, res) => {
        try {
            const { transactionId } = req.body;

            if (!transactionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Transaction ID is required!" }
                });
            }

            const idCheck = validateUuid(transactionId, 'transactionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify transaction exists
            const userId = req.authenticatedUserId;
            const transaction = await Model.readById(transactionId, userId);
            if (!transaction) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Transaction not found!" }
                });
            }

            const success = await Model.delete(transactionId, userId);

            if (success) {
                recordAuditLog({
                    userId: transaction.user_id || transaction.userId || req.user?.userId,
                    action: 'TRANSACTION_DELETE',
                    entityType: 'transaction',
                    entityId: transactionId,
                    summary: 'Transaction deleted',
                    req,
                });
                return res.status(200).json({
                    responseType: "S",
                    responseValue: { message: "Transaction deleted successfully." }
                });
            } else {
                return res.status(500).json({
                    responseType: "F",
                    responseValue: { message: "Failed to delete transaction!" }
                });
            }
        } catch (error) {
            logger.error('Error deleting transaction:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Get transaction statistics
     * Body: { userId, personId?, transactionFunctionId?, startDate?, endDate? }
     */
    getStats: async (req, res) => {
        try {
            const { personId, transactionFunctionId, defaultFunctionId, functionSource, startDate, endDate } = req.body;
            const userId = req.authenticatedUserId;

            if (!userId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "User ID is required!" }
                });
            }

            const idCheck = validateUuidFields({ userId, personId, transactionFunctionId, defaultFunctionId });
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
                personId: personId || null,
                transactionFunctionId: transactionFunctionId || null,
                defaultFunctionId: defaultFunctionId || null,
                functionSource: functionSource || null,
                startDate: startDate || null,
                endDate: endDate || null
            };

            const stats = await Model.getStats(userId, filters);

            return res.status(200).json({
                responseType: "S",
                responseValue: stats
            });
        } catch (error) {
            logger.error('Error fetching transaction stats:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Get all transactions for a specific person
     * Params: personId (UUID) | Body: { userId, limit?, offset? }
     */
    getByPerson: async (req, res) => {
        try {
            const { limit = 50, offset = 0 } = req.body;
            const userId = req.authenticatedUserId;
            const personId = req.params.personId || req.body.personId;

            if (!userId || !personId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "User ID and Person ID are required!" }
                });
            }

            const idCheck = validateUuidFields({ userId, personId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            // Verify user exists
            const user = await User.findById(userId);
            if (!user) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Specified user not found!" }
                });
            }

            // Verify person exists and belongs to user
            const person = await PersonModel.readByIdForUser(personId, userId);
            if (!person) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Requested person not found!" }
                });
            }

            const transactions = await Model.getByPerson(userId, personId, limit, offset);

            return res.status(200).json({
                responseType: "S",
                count: transactions.length,
                responseValue: transactions
            });
        } catch (error) {
            logger.error('Error fetching person transactions:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Admin: get all transactions across users
     * Body: { search?, userId?, personId?, transactionFunctionId?, type?, startDate?, endDate? }
     */
    adminList: async (req, res) => {
        try {
            const {
                search,
                userId,
                personId,
                transactionFunctionId,
                type,
                startDate,
                endDate,
                page,
                limit,
            } = req.body;

            const idCheck = validateUuidFields({ userId, personId, transactionFunctionId });
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const pageNum = Math.max(1, parseInt(page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
            const offset = (pageNum - 1) * pageSize;

            const filters = {
                search: search ? String(search).trim() : null,
                userId: userId ? String(userId).trim() : null,
                personId: personId ? String(personId).trim() : null,
                transactionFunctionId: transactionFunctionId ? String(transactionFunctionId).trim() : null,
                type: type || null,
                startDate: startDate || null,
                endDate: endDate || null,
                limit: pageSize,
                offset,
            };

            const { rows, total } = await Model.readAllForAdmin(filters);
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
            logger.error('Error fetching admin transactions:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Admin: soft-delete a single transaction
     * Body: { transactionId }
     */
    adminDelete: async (req, res) => {
        try {
            const { transactionId } = req.body;

            if (!transactionId) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Transaction ID is required!" }
                });
            }

            const idCheck = validateUuid(transactionId, 'transactionId');
            if (!idCheck.ok) return sendUuidError(res, idCheck.message);

            const transaction = await Model.readById(transactionId);
            if (!transaction) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "Transaction not found!" }
                });
            }

            const success = await Model.delete(transactionId);
            if (!success) {
                return res.status(500).json({
                    responseType: "F",
                    responseValue: { message: "Failed to delete transaction!" }
                });
            }

            clearTransactionCaches(transaction.userId || transaction.user_id);
            recordAuditLog({
                userId: transaction.userId || transaction.user_id || req.user?.userId,
                action: 'TRANSACTION_DELETE',
                entityType: 'transaction',
                entityId: transactionId,
                summary: 'Transaction deleted by admin',
                req,
            });

            return res.status(200).json({
                responseType: "S",
                responseValue: {
                    message: "Transaction deleted successfully.",
                    transactionId: String(transactionId),
                    deletedCount: 1,
                }
            });
        } catch (error) {
            logger.error('Error admin deleting transaction:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },

    /**
     * Admin: soft-delete multiple transactions
     * Body: { transactionIds: string[] }
     */
    adminDeleteBulk: async (req, res) => {
        try {
            const ids = Array.isArray(req.body?.transactionIds)
                ? req.body.transactionIds
                : Array.isArray(req.body?.ids)
                    ? req.body.ids
                    : [];
            const uniqueIds = [
                ...new Set(ids.map((id) => String(id).trim()).filter(Boolean)),
            ];

            if (uniqueIds.length === 0) {
                return res.status(400).json({
                    responseType: "F",
                    responseValue: { message: "Select at least one transaction to delete." }
                });
            }

            for (const id of uniqueIds) {
                const idCheck = validateUuid(id, 'transactionId');
                if (!idCheck.ok) return sendUuidError(res, idCheck.message);
            }

            const { deletedCount, userIds } = await Model.deleteMultiple(uniqueIds);
            if (!deletedCount) {
                return res.status(404).json({
                    responseType: "F",
                    responseValue: { message: "No matching transactions were deleted." }
                });
            }

            (userIds || []).forEach((userId) => clearTransactionCaches(userId));
            if (!userIds || userIds.length === 0) {
                cache.del('dashboard:stats');
                cache.del('dashboard:detailed');
            }

            recordAuditLog({
                userId: req.user?.userId,
                action: 'TRANSACTION_DELETE_BULK',
                entityType: 'transaction',
                entityId: uniqueIds.join(','),
                summary: `Admin deleted ${deletedCount} transaction(s)`,
                req,
            });

            return res.status(200).json({
                responseType: "S",
                responseValue: {
                    message: `Deleted ${deletedCount} transaction(s).`,
                    deletedCount,
                }
            });
        } catch (error) {
            logger.error('Error bulk deleting transactions:', error);
            return res.status(500).json({
                responseType: "F",
                responseValue: { message: error.toString() }
            });
        }
    },
};
