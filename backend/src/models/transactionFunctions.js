const db = require('../config/database');
const { generateUUID, toBinaryUUID, fromBinaryUUID } = require('../helpers/uuid');
const { getDbIdMode } = require('../helpers/dbIdMode');

const Model = {
    /**
     * Create a new transaction function
     */
    async create(payload) {
        const { userId, functionName, functionDate, location, notes, imageUrl } = payload;
        const idMode = await getDbIdMode(db);
        const rowValues = [
            toBinaryUUID(userId),
            functionName,
            functionDate || null,
            location || null,
            notes || null,
            imageUrl || null
        ];

        if (idMode === 'uuid') {
            const id = generateUUID();
            const [result] = await db.query(
                `INSERT INTO transaction_functions (id, user_id, function_name, function_date, location, notes, image_url)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [toBinaryUUID(id), ...rowValues]
            );
            return { insertId: String(id), affectedRows: result.affectedRows };
        }

        const [result] = await db.query(
            `INSERT INTO transaction_functions (user_id, function_name, function_date, location, notes, image_url)
             VALUES (?, ?, ?, ?, ?, ?)`,
            rowValues
        );
        return { insertId: String(result.insertId), affectedRows: result.affectedRows };
    },

    /**
     * Get all transaction functions for a user
     */
    async readAll(userId, filters = {}) {
        const { startDate = null, endDate = null, limit = 100, offset = 0 } = filters;

        let query = `
            SELECT tf.id, tf.user_id, tf.function_name, tf.function_date, tf.location, tf.notes,
                   tf.image_url, tf.created_at, tf.updated_at,
                   COALESCE(SUM(CASE WHEN t.type = 'INVEST' THEN t.amount ELSE 0 END), 0) AS total_invest,
                   COALESCE(SUM(CASE WHEN t.type = 'RETURN' THEN t.amount ELSE 0 END), 0) AS total_return
            FROM transaction_functions tf
            LEFT JOIN transactions t
              ON t.transaction_function_id = tf.id
             AND t.user_id = tf.user_id
              AND EXISTS (
                  SELECT 1 FROM persons p
                  WHERE p.id = t.person_id AND p.user_id = t.user_id
              )
             AND (t.is_deleted = 0 OR t.is_deleted IS NULL)
            WHERE tf.user_id = ? AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
        `;

        const params = [toBinaryUUID(userId)];

        if (startDate) {
            query += ` AND tf.function_date >= ?`;
            params.push(startDate);
        }

        if (endDate) {
            query += ` AND tf.function_date <= ?`;
            params.push(endDate);
        }

        query += ` GROUP BY tf.id ORDER BY tf.function_date DESC LIMIT ? OFFSET ?`;
        params.push(limit, offset);

        const [rows] = await db.query(query, params);

        return rows.map(r => ({
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            functionName: r.function_name,
            functionDate: r.function_date,
            location: r.location,
            notes: r.notes,
            imageUrl: r.image_url,
            totalInvest: parseFloat(r.total_invest || 0),
            totalReturn: parseFloat(r.total_return || 0),
            createdAt: r.created_at,
            updatedAt: r.updated_at
        }));
    },

    /**
     * Get all transaction functions across users for admin listing
     */
    async readAllForAdmin(filters = {}) {
        const { search = null, userId = null, limit = null, offset = 0 } = filters;

        let where = `WHERE (tf.is_deleted = 0 OR tf.is_deleted IS NULL)`;
        const params = [];

        if (userId) {
            where += ` AND tf.user_id = ?`;
            params.push(toBinaryUUID(userId));
        }

        if (search) {
            where += ` AND (
                tf.function_name LIKE ? OR
                tf.location LIKE ? OR
                tf.notes LIKE ? OR
                u.full_name LIKE ? OR
                u.email LIKE ? OR
                u.mobile LIKE ?
            )`;
            const searchTerm = `%${search}%`;
            params.push(
                searchTerm,
                searchTerm,
                searchTerm,
                searchTerm,
                searchTerm,
                searchTerm,
            );
        }

        const joinSql = `
            FROM transaction_functions tf
            LEFT JOIN users u ON tf.user_id = u.id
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
            SELECT tf.id, tf.user_id, tf.function_name, tf.function_date, tf.location, tf.notes, tf.image_url,
                   tf.created_at, tf.updated_at,
                   u.full_name AS user_full_name, u.email AS user_email, u.mobile AS user_mobile
            ${joinSql}
            ORDER BY tf.created_at DESC, tf.function_date DESC
        `;
        const dataParams = [...params];
        if (limit != null) {
            query += ` LIMIT ? OFFSET ?`;
            dataParams.push(Number(limit), Number(offset) || 0);
        }

        const [rows] = await db.query(query, dataParams);

        const mapped = rows.map((r) => ({
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            functionName: r.function_name,
            functionDate: r.function_date,
            location: r.location,
            notes: r.notes,
            imageUrl: r.image_url,
            userName: r.user_full_name || null,
            userEmail: r.user_email || null,
            userMobile: r.user_mobile || null,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
        }));

        if (limit != null) {
            return { rows: mapped, total };
        }
        return mapped;
    },

    /**
     * Get single transaction function by ID
     */
    async readById(functionId) {
        const [rows] = await db.query(
            `SELECT id, user_id, function_name, function_date, location, notes, image_url, created_at, updated_at
             FROM transaction_functions
             WHERE id = ? AND (is_deleted = 0 OR is_deleted IS NULL)`,
            [toBinaryUUID(functionId)]
        );

        if (rows.length === 0) return null;

        const r = rows[0];
        return {
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            functionName: r.function_name,
            functionDate: r.function_date,
            location: r.location,
            notes: r.notes,
            imageUrl: r.image_url,
            createdAt: r.created_at,
            updatedAt: r.updated_at
        };
    },

    async readByIdForUser(functionId, userId) {
        const [rows] = await db.query(
            `SELECT id, user_id, function_name, function_date, location, notes, image_url, created_at, updated_at
             FROM transaction_functions
             WHERE id = ? AND user_id = ? AND (is_deleted = 0 OR is_deleted IS NULL)`,
            [toBinaryUUID(functionId), toBinaryUUID(userId)]
        );

        if (rows.length === 0) return null;

        const r = rows[0];
        return {
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            functionName: r.function_name,
            functionDate: r.function_date,
            location: r.location,
            notes: r.notes,
            imageUrl: r.image_url,
            createdAt: r.created_at,
            updatedAt: r.updated_at
        };
    },

    /**
     * Update transaction function
     */
    async update(functionId, payload, userId) {
        const { functionName, functionDate, location, notes, imageUrl } = payload;

        const [result] = await db.query(
            `UPDATE transaction_functions SET
                function_name = ?, function_date = ?, location = ?, notes = ?, image_url = ?,
                updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ?`,
            [
                functionName,
                functionDate || null,
                location || null,
                notes || null,
                imageUrl || null,
                toBinaryUUID(functionId),
                toBinaryUUID(userId)
            ]
        );

        return result.changedRows > 0;
    },

    /**
     * Delete transaction function (soft delete)
     */
    async delete(functionId, userId) {
        const [result] = await db.query(
            `UPDATE transaction_functions SET is_deleted = 1, deleted_at = CURRENT_TIMESTAMP
             WHERE id = ? AND user_id = ?`,
            [toBinaryUUID(functionId), toBinaryUUID(userId)]
        );
        return result.changedRows > 0;
    },

    /**
     * Get function with transaction summary
     */
    async getFunctionWithStats(functionId, userId) {
        const [rows] = await db.query(
            `SELECT 
                tf.id, tf.user_id, tf.function_name, tf.function_date, tf.location, tf.notes, tf.image_url,
                tf.created_at, tf.updated_at,
                COUNT(DISTINCT t.id) as transactionCount,
                SUM(CASE WHEN t.type = 'INVEST' THEN t.amount ELSE 0 END) as totalInvest,
                SUM(CASE WHEN t.type = 'RETURN' THEN t.amount ELSE 0 END) as totalReturn
             FROM transaction_functions tf
             LEFT JOIN transactions t
               ON tf.id = t.transaction_function_id
              AND t.user_id = tf.user_id
              AND EXISTS (
                  SELECT 1 FROM persons p
                  WHERE p.id = t.person_id AND p.user_id = t.user_id
              )
              AND (t.is_deleted = 0 OR t.is_deleted IS NULL)
             WHERE tf.id = ? AND tf.user_id = ? AND (tf.is_deleted = 0 OR tf.is_deleted IS NULL)
             GROUP BY tf.id`,
            [toBinaryUUID(functionId), toBinaryUUID(userId)]
        );

        if (rows.length === 0) return null;

        const r = rows[0];
        return {
            id: fromBinaryUUID(r.id),
            userId: fromBinaryUUID(r.user_id),
            functionName: r.function_name,
            functionDate: r.function_date,
            location: r.location,
            notes: r.notes,
            imageUrl: r.image_url,
            transactionCount: r.transactionCount,
            totalInvest: parseFloat(r.totalInvest || 0),
            totalReturn: parseFloat(r.totalReturn || 0),
            netAmount: parseFloat(r.totalInvest || 0) - parseFloat(r.totalReturn || 0),
            createdAt: r.created_at,
            updatedAt: r.updated_at
        };
    }
};

module.exports = Model;
