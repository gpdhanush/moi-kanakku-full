const db = require('../config/database');
const { generateUUID, toBinaryUUID, fromBinaryUUID } = require('../helpers/uuid');
const { getDbIdMode } = require('../helpers/dbIdMode');

function resolveFunctionName(row) {
    return row.transaction_function_name || row.linked_function_name || row.user_function_name || row.default_function_name || null;
}

function buildFunctionDetails(row) {
    const name = resolveFunctionName(row);
    if (!name) return null;

    const isDefaultFunction = Boolean(row.default_function_id) || (
        !row.transaction_function_name &&
        !row.linked_function_name &&
        !row.user_function_name &&
        Boolean(row.default_function_name)
    );
    return {
        name,
        date: isDefaultFunction ? null : row.function_date,
        location: isDefaultFunction ? null : row.location
    };
}

const Model = {
    /**
     * Create a new transaction
     * Links person + transaction_function + amount
     */
    async create(payload) {
        const {
            userId,
            personId,
            transactionFunctionId,
            defaultFunctionId,
            transactionFunctionName,
            transactionDate,
            type, // INVEST or RETURN
            amount,
            itemName,
            notes,
            isCustom = 0,
            customFunction = null
        } = payload;

        const idMode = await getDbIdMode(db);
        const rowValues = [
            toBinaryUUID(userId),
            toBinaryUUID(personId),
            transactionFunctionId ? toBinaryUUID(transactionFunctionId) : null,
            defaultFunctionId ? toBinaryUUID(defaultFunctionId) : null,
            transactionFunctionName || null,
            transactionDate,
            type,
            amount ?? null,
            itemName || null,
            notes || null,
            isCustom ? 1 : 0,
            customFunction || null
        ];

        if (idMode === 'uuid') {
            const id = generateUUID();
            const [result] = await db.query(
                `INSERT INTO transactions (
                    id, user_id, person_id, transaction_function_id, default_function_id, transaction_function_name,
                    transaction_date, type, amount, item_name, notes, is_custom, custom_function
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [toBinaryUUID(id), ...rowValues]
            );
            return { insertId: String(id), affectedRows: result.affectedRows };
        }

        const [result] = await db.query(
            `INSERT INTO transactions (
                user_id, person_id, transaction_function_id, default_function_id, transaction_function_name,
                transaction_date, type, amount, item_name, notes, is_custom, custom_function
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            rowValues
        );
        return { insertId: String(result.insertId), affectedRows: result.affectedRows };
    },

    /**
     * Get transactions for a user with optional filters + SQL pagination.
     * Returns { rows, total } when limit is provided; otherwise returns mapped array
     * for backward compatibility with callers that expect a plain list.
     */
    async readAll(userId, filters = {}) {
        const {
            personId = null,
            transactionFunctionId = null,
            defaultFunctionId = null,
            functionSource = null,
            type = null,
            startDate = null,
            endDate = null,
            search = null,
            limit = null,
            offset = 0,
        } = filters;

        let where = `WHERE t.user_id = ? AND (t.is_deleted = 0 OR t.is_deleted IS NULL)`;
        const params = [toBinaryUUID(userId)];

        if (personId) {
            where += ` AND t.person_id = ?`;
            params.push(toBinaryUUID(personId));
        }

        if (transactionFunctionId) {
            where += ` AND t.transaction_function_id = ?`;
            params.push(toBinaryUUID(transactionFunctionId));
        }

        if (defaultFunctionId) {
            where += ` AND t.default_function_id = ?`;
            params.push(toBinaryUUID(defaultFunctionId));
        }

        if (functionSource === 'personal') {
            where += ` AND t.transaction_function_id IS NOT NULL`;
        } else if (functionSource === 'default') {
            where += ` AND t.default_function_id IS NOT NULL`;
        }

        if (type) {
            where += ` AND t.type = ?`;
            params.push(type);
        }

        if (startDate) {
            where += ` AND t.transaction_date >= ?`;
            params.push(startDate.includes(' ') || startDate.length > 10 ? startDate : `${startDate} 00:00:00`);
        }

        if (endDate) {
            where += ` AND t.transaction_date <= ?`;
            params.push(endDate.includes(' ') || endDate.length > 10 ? endDate : `${endDate} 23:59:59`);
        }

        if (search && typeof search === 'string' && search.trim()) {
            const searchTerm = `%${search.trim()}%`;
            where += ` AND (
                p.first_name LIKE ? OR p.last_name LIKE ? OR p.mobile LIKE ? OR p.city LIKE ?
                OR t.item_name LIKE ? OR t.notes LIKE ? OR t.transaction_function_name LIKE ?
                OR tf.function_name LIKE ? OR df.name LIKE ?
            )`;
            params.push(
                searchTerm, searchTerm, searchTerm, searchTerm,
                searchTerm, searchTerm, searchTerm,
                searchTerm, searchTerm,
            );
        }

        const joinSql = `
            FROM transactions t
            INNER JOIN persons p ON t.person_id = p.id AND p.user_id = t.user_id
            LEFT JOIN transaction_functions tf
              ON t.transaction_function_id = tf.id
             AND tf.user_id = t.user_id
             AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
            LEFT JOIN default_functions df
              ON t.default_function_id = df.id
             AND df.is_deleted = 0
            ${where}
              AND (t.transaction_function_id IS NULL OR tf.id IS NOT NULL)
              AND (t.default_function_id IS NULL OR df.id IS NOT NULL)
        `;

        let total = null;
        if (limit != null) {
            const [countRows] = await db.query(
                `SELECT COUNT(*) AS total ${joinSql}`,
                params,
            );
            total = Number(countRows[0]?.total || 0);
        }

        let query = `
                 SELECT t.id, t.user_id, t.person_id, t.transaction_function_id, t.default_function_id,
                     t.transaction_function_name,
                     t.transaction_date, t.type, t.amount, t.item_name, t.notes, t.is_custom, t.custom_function,
                     t.created_at, t.updated_at, t.is_deleted,
                     p.first_name, p.last_name, p.mobile, p.city, p.occupation,
                     tf.function_name AS linked_function_name, tf.function_date, tf.location,
                     df.name AS default_function_name
            ${joinSql}
            ORDER BY t.transaction_date DESC, t.id DESC
        `;
        const dataParams = [...params];

        if (limit != null) {
            query += ` LIMIT ? OFFSET ?`;
            dataParams.push(Number(limit), Number(offset));
        }

        const [rows] = await db.query(query, dataParams);

        const mapped = rows.map(r => {
            const functionName = resolveFunctionName(r);

            return {
                id: fromBinaryUUID(r.id),
                userId: fromBinaryUUID(r.user_id),
                personId: fromBinaryUUID(r.person_id),
                transactionFunctionId: r.transaction_function_id ? fromBinaryUUID(r.transaction_function_id) : null,
                defaultFunctionId: r.default_function_id ? fromBinaryUUID(r.default_function_id) : null,
                functionSource: r.default_function_id ? 'default' : (r.transaction_function_id ? 'personal' : null),
                transactionFunctionName: functionName,
                transactionDate: r.transaction_date,
                type: r.type,
                amount: r.amount,
                itemName: r.item_name,
                notes: r.notes,
                isCustom: r.is_custom === 1,
                customFunction: r.custom_function,
                isDeleted: r.is_deleted === 1,
                person: {
                    firstName: r.first_name,
                    lastName: r.last_name,
                    mobile: r.mobile,
                    city: r.city,
                    occupation: r.occupation
                },
                function: buildFunctionDetails(r),
                createdAt: r.created_at,
                updatedAt: r.updated_at
            };
        });

        if (limit != null) {
            return { rows: mapped, total };
        }
        return mapped;
    },

    /**
     * Get all transactions across users for admin listing
     */
    async readAllForAdmin(filters = {}) {
        const {
            search = null,
            userId = null,
            personId = null,
            transactionFunctionId = null,
            defaultFunctionId = null,
            functionSource = null,
            type = null,
            startDate = null,
            endDate = null,
            limit = null,
            offset = 0,
        } = filters;

        let where = `WHERE (t.is_deleted = 0 OR t.is_deleted IS NULL)`;
        const params = [];

        if (userId) {
            where += ` AND t.user_id = ?`;
            params.push(toBinaryUUID(userId));
        }

        if (personId) {
            where += ` AND t.person_id = ?`;
            params.push(toBinaryUUID(personId));
        }

        if (transactionFunctionId) {
            where += ` AND t.transaction_function_id = ?`;
            params.push(toBinaryUUID(transactionFunctionId));
        }

        if (defaultFunctionId) {
            where += ` AND t.default_function_id = ?`;
            params.push(toBinaryUUID(defaultFunctionId));
        }

        if (functionSource === 'personal') {
            where += ` AND t.transaction_function_id IS NOT NULL`;
        } else if (functionSource === 'default') {
            where += ` AND t.default_function_id IS NOT NULL`;
        }

        if (type) {
            where += ` AND t.type = ?`;
            params.push(type);
        }

        if (startDate) {
            where += ` AND t.transaction_date >= ?`;
            params.push(startDate.includes(' ') || startDate.length > 10 ? startDate : `${startDate} 00:00:00`);
        }

        if (endDate) {
            where += ` AND t.transaction_date <= ?`;
            params.push(endDate.includes(' ') || endDate.length > 10 ? endDate : `${endDate} 23:59:59`);
        }

        if (search) {
            where += ` AND (
                p.first_name LIKE ? OR
                p.last_name LIKE ? OR
                p.mobile LIKE ? OR
                p.city LIKE ? OR
                p.occupation LIKE ? OR
                tf.function_name LIKE ? OR
                df.name LIKE ? OR
                t.transaction_function_name LIKE ? OR
                t.item_name LIKE ? OR
                t.notes LIKE ? OR
                t.custom_function LIKE ? OR
                u.full_name LIKE ? OR
                u.email LIKE ? OR
                u.mobile LIKE ? OR
                CAST(t.amount AS CHAR) LIKE ?
            )`;
            const searchTerm = `%${search}%`;
            params.push(
                searchTerm, searchTerm, searchTerm, searchTerm, searchTerm,
                searchTerm, searchTerm, searchTerm, searchTerm, searchTerm,
                searchTerm, searchTerm, searchTerm, searchTerm, searchTerm
            );
        }

        const joinSql = `
            FROM transactions t
            LEFT JOIN persons p ON t.person_id = p.id AND p.user_id = t.user_id
            LEFT JOIN transaction_functions tf
              ON t.transaction_function_id = tf.id AND tf.user_id = t.user_id
            LEFT JOIN default_functions df ON t.default_function_id = df.id
            LEFT JOIN users u ON t.user_id = u.id
            ${where}
        `;

        let total = null;
        if (limit != null) {
            const [countRows] = await db.query(
                `SELECT COUNT(*) AS total ${joinSql}`,
                params,
            );
            total = Number(countRows[0]?.total || 0);
        }

        let query = `
            SELECT t.id, t.user_id, t.person_id, t.transaction_function_id, t.default_function_id,
                   t.transaction_function_name,
                   t.transaction_date, t.type, t.amount, t.item_name, t.notes, t.is_custom, t.custom_function,
                   t.created_at, t.updated_at,
                   p.first_name, p.last_name, p.mobile, p.city, p.occupation,
                   tf.function_name AS user_function_name, tf.function_date, tf.location,
                   df.name AS default_function_name,
                   u.full_name AS user_full_name, u.email AS user_email, u.mobile AS user_mobile
            ${joinSql}
            ORDER BY t.transaction_date DESC, t.created_at DESC
        `;
        const dataParams = [...params];
        if (limit != null) {
            query += ` LIMIT ? OFFSET ?`;
            dataParams.push(Number(limit), Number(offset) || 0);
        }

        const [rows] = await db.query(query, dataParams);

        const mapped = rows.map(r => {
            const resolvedFunctionName = resolveFunctionName(r);

            return {
                id: fromBinaryUUID(r.id),
                userId: fromBinaryUUID(r.user_id),
                userName: r.user_full_name || null,
                userEmail: r.user_email || null,
                userMobile: r.user_mobile || null,
                personId: fromBinaryUUID(r.person_id),
                transactionFunctionId: r.transaction_function_id ? fromBinaryUUID(r.transaction_function_id) : null,
                defaultFunctionId: r.default_function_id ? fromBinaryUUID(r.default_function_id) : null,
                functionSource: r.default_function_id ? 'default' : (r.transaction_function_id ? 'personal' : null),
                transactionFunctionName: resolvedFunctionName,
                transactionDate: r.transaction_date,
                type: r.type,
                amount: r.amount,
                itemName: r.item_name,
                notes: r.notes,
                isCustom: r.is_custom === 1,
                customFunction: r.custom_function,
                person: {
                    firstName: r.first_name,
                    lastName: r.last_name,
                    mobile: r.mobile,
                    city: r.city,
                    occupation: r.occupation
                },
                function: buildFunctionDetails(r),
                createdAt: r.created_at,
                updatedAt: r.updated_at
            };
        });

        if (limit != null) {
            return { rows: mapped, total };
        }
        return mapped;
    },

    /**
     * Get single transaction by ID
     */
    async readById(transactionId, userId = null) {
        const ownerClause = userId ? ' AND t.user_id = ?' : '';
        const [rows] = await db.query(
                `SELECT t.id, t.user_id, t.person_id, t.transaction_function_id, t.default_function_id,
                    t.transaction_function_name,
                    t.transaction_date, t.type, t.amount, t.item_name, t.notes, t.is_custom, t.custom_function,
                    t.created_at, t.updated_at,
                    p.first_name, p.last_name, p.mobile, p.city, p.occupation,
                    tf.function_name AS user_function_name, tf.function_date, tf.location,
                    df.name AS default_function_name
             FROM transactions t
             INNER JOIN persons p ON t.person_id = p.id AND p.user_id = t.user_id
             LEFT JOIN transaction_functions tf
               ON t.transaction_function_id = tf.id
              AND tf.user_id = t.user_id
              AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
             LEFT JOIN default_functions df ON t.default_function_id = df.id AND df.is_deleted = 0
             WHERE t.id = ?${ownerClause}
               AND (t.is_deleted = 0 OR t.is_deleted IS NULL)
               AND (t.transaction_function_id IS NULL OR tf.id IS NOT NULL)
               AND (t.default_function_id IS NULL OR df.id IS NOT NULL)`,
            [
                toBinaryUUID(transactionId),
                ...(userId ? [toBinaryUUID(userId)] : []),
            ]
        );

        if (rows.length === 0) return null;

        const r = rows[0];
        return {
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            personId: fromBinaryUUID(r.person_id),
            transactionFunctionId: r.transaction_function_id ? fromBinaryUUID(r.transaction_function_id) : null,
            defaultFunctionId: r.default_function_id ? fromBinaryUUID(r.default_function_id) : null,
            functionSource: r.default_function_id ? 'default' : (r.transaction_function_id ? 'personal' : null),
            transactionFunctionName: resolveFunctionName(r),
            transactionDate: r.transaction_date,
            type: r.type,
            amount: r.amount,
            itemName: r.item_name,
            notes: r.notes,
            isCustom: r.is_custom === 1,
            customFunction: r.custom_function,
            person: {
                firstName: r.first_name,
                lastName: r.last_name,
                mobile: r.mobile,
                city: r.city,
                occupation: r.occupation
            },
            function: buildFunctionDetails(r),
            createdAt: r.created_at,
            updatedAt: r.updated_at
        };
    },

    /**
     * Update a transaction
     */
    async update(transactionId, userId, payload) {
        const {
            transactionDate,
            type,
            amount,
            itemName,
            notes,
            transactionFunctionId,
            defaultFunctionId,
            transactionFunctionName,
            isCustom = 0,
            customFunction = null
        } = payload;

        const [result] = await db.query(
            `UPDATE transactions SET 
                transaction_date = ?, type = ?,
                amount = ?, item_name = ?, notes = ?, transaction_function_id = ?,
                default_function_id = ?, transaction_function_name = ?,
                is_custom = ?, custom_function = ?,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ?`,
            [
                transactionDate,
                type,
                amount ?? null,
                itemName || null,
                notes || null,
                transactionFunctionId ? toBinaryUUID(transactionFunctionId) : null,
                defaultFunctionId ? toBinaryUUID(defaultFunctionId) : null,
                transactionFunctionName || null,
                isCustom ? 1 : 0,
                customFunction || null,
                toBinaryUUID(transactionId),
                toBinaryUUID(userId)
            ]
        );

        return result.changedRows > 0;
    },

    /**
     * Delete transaction (soft delete)
     */
    async delete(transactionId, userId = null) {
        const ownerClause = userId ? ' AND user_id = ?' : '';
        const [result] = await db.query(
            `UPDATE transactions SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP
             WHERE id = ?${ownerClause} AND (is_deleted = 0 OR is_deleted IS NULL)`,
            [
                toBinaryUUID(transactionId),
                ...(userId ? [toBinaryUUID(userId)] : []),
            ]
        );
        return result.changedRows > 0 || result.affectedRows > 0;
    },

    /**
     * Soft-delete multiple transactions (admin)
     * @returns {{ deletedCount: number, userIds: string[] }}
     */
    async deleteMultiple(transactionIds = []) {
        const list = (transactionIds || [])
            .map((id) => String(id).trim())
            .filter(Boolean);
        if (list.length === 0) {
            return { deletedCount: 0, userIds: [] };
        }

        const binaryIds = list.map((id) => toBinaryUUID(id));
        const placeholders = binaryIds.map(() => '?').join(',');

        const [rows] = await db.query(
            `SELECT user_id FROM transactions
             WHERE id IN (${placeholders}) AND (is_deleted = 0 OR is_deleted IS NULL)`,
            binaryIds
        );

        const [result] = await db.query(
            `UPDATE transactions SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP
             WHERE id IN (${placeholders}) AND (is_deleted = 0 OR is_deleted IS NULL)`,
            binaryIds
        );

        const userIds = [
            ...new Set(
                (rows || [])
                    .map((row) => fromBinaryUUID(row.user_id))
                    .filter(Boolean)
            ),
        ];

        return {
            deletedCount: result.affectedRows || 0,
            userIds,
        };
    },

    /**
     * Get transaction summary statistics
     */
    async getStats(userId, filters = {}) {
        const {
            personId = null,
            transactionFunctionId = null,
            defaultFunctionId = null,
            functionSource = null,
            startDate = null,
            endDate = null,
        } = filters;

        let query = `
            SELECT 
                type,
                COUNT(*) as count,
                SUM(amount) as totalAmount
            FROM transactions
            WHERE user_id = ? AND (is_deleted = 0 OR is_deleted IS NULL)
              AND EXISTS (
                  SELECT 1 FROM persons p
                  WHERE p.id = transactions.person_id AND p.user_id = transactions.user_id
              )
              AND (
                  transactions.transaction_function_id IS NULL OR EXISTS (
                      SELECT 1 FROM transaction_functions tf
                      WHERE tf.id = transactions.transaction_function_id
                        AND tf.user_id = transactions.user_id
                        AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
                  )
              )
              AND (
                  transactions.default_function_id IS NULL OR EXISTS (
                      SELECT 1 FROM default_functions df
                      WHERE df.id = transactions.default_function_id AND df.is_deleted = 0
                  )
              )
        `;

        const params = [toBinaryUUID(userId)];

        if (personId) {
            query += ` AND person_id = ?`;
            params.push(toBinaryUUID(personId));
        }

        if (transactionFunctionId) {
            query += ` AND transaction_function_id = ?`;
            params.push(toBinaryUUID(transactionFunctionId));
        }

        if (defaultFunctionId) {
            query += ` AND default_function_id = ?`;
            params.push(toBinaryUUID(defaultFunctionId));
        }

        if (functionSource === 'personal') {
            query += ` AND transaction_function_id IS NOT NULL`;
        } else if (functionSource === 'default') {
            query += ` AND default_function_id IS NOT NULL`;
        }

        if (startDate) {
            query += ` AND DATE(transaction_date) >= ?`;
            params.push(startDate);
        }

        if (endDate) {
            query += ` AND DATE(transaction_date) <= ?`;
            params.push(endDate);
        }

        query += ` GROUP BY type`;

        const [rows] = await db.query(query, params);

        const stats = {
            investTotal: 0,
            returnTotal: 0,
            netAmount: 0
        };

        rows.forEach(row => {
            if (row.type === 'INVEST') {
                stats.investTotal = parseFloat(row.totalAmount || 0);
            } else if (row.type === 'RETURN') {
                stats.returnTotal = parseFloat(row.totalAmount || 0);
            }
        });

        stats.netAmount = stats.investTotal - stats.returnTotal;

        return stats;
    },

    /**
     * Get all transactions by person (history)
     */
    async getByPerson(userId, personId, limit = 50, offset = 0) {
        const [rows] = await db.query(
            `SELECT t.id, t.transaction_date, t.type, t.amount, t.item_name, t.notes, t.is_custom, t.custom_function,
                    t.transaction_function_id, t.default_function_id,
                    t.transaction_function_name, t.created_at, t.updated_at,
                    tf.function_name AS user_function_name, tf.function_date,
                    df.name AS default_function_name
             FROM transactions t
             INNER JOIN persons p ON p.id = t.person_id AND p.user_id = t.user_id
             LEFT JOIN transaction_functions tf
               ON t.transaction_function_id = tf.id AND tf.user_id = t.user_id
              AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
             LEFT JOIN default_functions df ON t.default_function_id = df.id AND df.is_deleted = 0
             WHERE t.user_id = ? AND t.person_id = ? 
               AND (t.is_deleted = 0 OR t.is_deleted IS NULL)
               AND (t.transaction_function_id IS NULL OR tf.id IS NOT NULL)
               AND (t.default_function_id IS NULL OR df.id IS NOT NULL)
             ORDER BY t.transaction_date DESC
             LIMIT ? OFFSET ?`,
            [toBinaryUUID(userId), toBinaryUUID(personId), limit, offset]
        );

        return rows.map(r => ({
            id: fromBinaryUUID(r.id),
            transactionFunctionId: r.transaction_function_id ? fromBinaryUUID(r.transaction_function_id) : null,
            defaultFunctionId: r.default_function_id ? fromBinaryUUID(r.default_function_id) : null,
            functionSource: r.default_function_id ? 'default' : (r.transaction_function_id ? 'personal' : null),
            transactionFunctionName: resolveFunctionName(r),
            transactionDate: r.transaction_date,
            type: r.type,
            amount: r.amount,
            itemName: r.item_name,
            notes: r.notes,
            isCustom: r.is_custom === 1,
            customFunction: r.custom_function,
            function: buildFunctionDetails(r),
            createdAt: r.created_at,
            updatedAt: r.updated_at
        }));
    }
};

module.exports = Model;
