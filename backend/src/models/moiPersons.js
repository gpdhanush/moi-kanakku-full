const db = require('../config/database');
const { toBinaryUUID, fromBinaryUUID, generateUUID } = require('../helpers/uuid');
const { getDbIdMode } = require('../helpers/dbIdMode');
const table = "persons";

const Model = {
  async create(data) {
    const idMode = await getDbIdMode(db);
    const rowValues = [
      toBinaryUUID(data.userId),
      data.firstName,
      data.lastName || data.secondName || null,
      data.mobile || null,
      data.city || null,
      data.occupation || data.business || null,
    ];

    if (idMode === 'uuid') {
      const id = data.id || generateUUID();
      const [result] = await db.query(
        `INSERT INTO ${table} (id, user_id, first_name, last_name, mobile, city, occupation)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [toBinaryUUID(id), ...rowValues],
      );
      return { insertId: String(id), affectedRows: result.affectedRows };
    }

    const [result] = await db.query(
      `INSERT INTO ${table} (user_id, first_name, last_name, mobile, city, occupation)
       VALUES (?, ?, ?, ?, ?, ?)`,
      rowValues,
    );
    return { insertId: String(result.insertId), affectedRows: result.affectedRows };
  },

  async readAll(userId, search = null, { limit = null, offset = 0 } = {}) {
    let where = `WHERE user_id = ?`;
    const params = [toBinaryUUID(userId)];
    if (search) {
      where += ` AND (first_name LIKE ? OR last_name LIKE ? OR city LIKE ? OR mobile LIKE ? OR occupation LIKE ?)`;
      const searchTerm = `%${search}%`;
      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }

    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total FROM ${table} ${where}`,
      params,
    );
    const total = Number(countRows[0]?.total || 0);

    let query = `SELECT id, user_id, first_name, last_name, mobile, city, occupation, created_at, updated_at
                 FROM ${table}
                 ${where}
                 ORDER BY first_name ASC, last_name ASC`;
    const dataParams = [...params];

    if (limit != null) {
      query += ` LIMIT ? OFFSET ?`;
      dataParams.push(Number(limit), Number(offset));
    }

    const [result] = await db.query(query, dataParams);
    return {
      rows: result.map((r) => mapPersonRow(r)),
      total,
    };
  },

  async readAllForAdmin(filters = {}) {
    const { search = null, userId = null, limit = 100, offset = 0 } = filters;
    let query = `SELECT p.id, p.user_id, p.first_name, p.last_name, p.mobile, p.city, p.occupation, p.created_at, p.updated_at,
                            u.full_name AS user_full_name, u.email AS user_email, u.mobile AS user_mobile
                     FROM ${table} p
                     LEFT JOIN users u ON p.user_id = u.id
                     WHERE 1 = 1`;
    const params = [];

    if (userId) {
      query += ` AND p.user_id = ?`;
      params.push(toBinaryUUID(userId));
    }

    if (search) {
      query += ` AND (
                p.first_name LIKE ? OR
                p.last_name LIKE ? OR
                p.mobile LIKE ? OR
                p.city LIKE ? OR
                p.occupation LIKE ? OR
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
        searchTerm,
        searchTerm,
      );
    }

    query += ` ORDER BY p.created_at DESC, p.first_name ASC, p.last_name ASC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const [rows] = await db.query(query, params);
    return rows.map((row) => mapPersonRow(row));
  },

  async readById(id) {
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE id = ?`, [
      toBinaryUUID(id),
    ]);
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },

  async readByIdForUser(id, userId) {
    const [rows] = await db.query(
      `SELECT * FROM ${table} WHERE id = ? AND user_id = ?`,
      [toBinaryUUID(id), toBinaryUUID(userId)],
    );
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },

  async readByIdForAdmin(id) {
    const [rows] = await db.query(
      `SELECT p.*, u.full_name AS user_full_name, u.email AS user_email, u.mobile AS user_mobile
             FROM ${table} p
             LEFT JOIN users u ON p.user_id = u.id
             WHERE p.id = ?`,
      [toBinaryUUID(id)],
    );
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },
  async readByUserIdForAdmin(userId) {
    const [rows] = await db.query(
      `SELECT p.*, u.full_name AS user_full_name, u.email AS user_email, u.mobile AS user_mobile
             FROM ${table} p
             LEFT JOIN users u ON p.user_id = u.id
             WHERE p.user_id = ?
             ORDER BY p.created_at DESC, p.first_name ASC, p.last_name ASC`,
      [toBinaryUUID(userId)],
    );
    return rows.map((row) => mapPersonRow(row));
  },

  async findByMobile(userId, mobile) {
    const [rows] = await db.query(
      `SELECT * FROM ${table} 
            WHERE user_id = ? AND mobile = ?`,
      [toBinaryUUID(userId), mobile],
    );
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },

  async findDuplicate(userId, firstName, lastName, occupation, city, mobile) {
    let query = `SELECT * FROM ${table} 
            WHERE user_id = ? AND first_name = ?`;
    const params = [toBinaryUUID(userId), firstName];

    // Add conditions for other fields
    if (lastName) {
      query += ` AND last_name = ?`;
      params.push(lastName);
    } else {
      query += ` AND (last_name IS NULL OR last_name = '')`;
    }

    if (occupation) {
      query += ` AND occupation = ?`;
      params.push(occupation);
    } else {
      query += ` AND (occupation IS NULL OR occupation = '')`;
    }

    if (city) {
      query += ` AND city = ?`;
      params.push(city);
    } else {
      query += ` AND (city IS NULL OR city = '')`;
    }

    if (mobile) {
      query += ` AND mobile = ?`;
      params.push(mobile);
    } else {
      query += ` AND (mobile IS NULL OR mobile = '')`;
    }

    const [rows] = await db.query(query, params);
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },

  async update(data, userId = null) {
    const ownerClause = userId ? ' AND user_id = ?' : '';
    const [result] = await db.query(
      `UPDATE ${table} 
            SET first_name = ?, last_name = ?, 
                occupation = ?, city = ?, mobile = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?${ownerClause}`,
      [
        data.firstName,
        data.lastName || data.secondName || null,
        data.occupation || data.business || null,
        data.city || null,
        data.mobile || null,
        toBinaryUUID(data.id),
        ...(userId ? [toBinaryUUID(userId)] : []),
      ],
    );
    return result;
  },

  async delete(id, userId = null) {
    // Hard delete (persons table doesn't have is_deleted column)
    const ownerClause = userId ? ' AND user_id = ?' : '';
    const referenceGuard = userId
      ? ` AND NOT EXISTS (
          SELECT 1 FROM transactions t
          WHERE t.person_id = ${table}.id AND t.user_id <> ${table}.user_id
        )`
      : '';
    const [result] = await db.query(
      `DELETE FROM ${table} WHERE id = ?${ownerClause}${referenceGuard}`,
      [
        toBinaryUUID(id),
        ...(userId ? [toBinaryUUID(userId)] : []),
      ],
    );
    if (userId && result.affectedRows === 0) {
      const [foreignReferences] = await db.query(
        `SELECT 1 FROM transactions
         WHERE person_id = ? AND user_id <> ? LIMIT 1`,
        [toBinaryUUID(id), toBinaryUUID(userId)],
      );
      if (foreignReferences.length > 0) {
        return { ...result, blockedByForeignTransactions: true };
      }
    }
    return result;
  },

  async getPersonDetails(userId) {
    const [rows] = await db.query(
      `SELECT * FROM ${table} 
            WHERE user_id = ?
            ORDER BY created_at DESC LIMIT 1`,
      [toBinaryUUID(userId)],
    );
    if (!rows[0]) return null;
    return mapPersonRow(rows[0]);
  },
};

function mapPersonRow(r) {
    const id = fromBinaryUUID(r.id);
    const userId = fromBinaryUUID(r.user_id);
    return {
        id,
        mp_id: id, // for backward compatibility
        user_id: userId,
        mp_um_id: userId, // for backward compatibility
        first_name: r.first_name,
        mp_first_name: r.first_name, // for backward compatibility
        last_name: r.last_name,
        mp_second_name: r.last_name, // for backward compatibility
        mobile: r.mobile,
        mp_mobile: r.mobile, // for backward compatibility
        city: r.city,
        mp_city: r.city, // for backward compatibility
        occupation: r.occupation,
        mp_business: r.occupation, // for backward compatibility
        created_at: r.created_at,
        mp_create_dt: r.created_at, // for backward compatibility
        updated_at: r.updated_at,
        mp_update_dt: r.updated_at, // for backward compatibility
        userName: r.user_full_name || null,
        userEmail: r.user_email || null,
        userMobile: r.user_mobile || null,
        is_deleted: r.is_deleted || 0,
        mp_active: (r.is_deleted === 0 || r.is_deleted === null) ? 'Y' : 'N' // for backward compatibility
    };
}

module.exports = Model;
