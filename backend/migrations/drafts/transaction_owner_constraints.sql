-- DRAFT ONLY. Do not run against production.
-- This schema draft targets the BIGINT UNSIGNED/InnoDB structure in the
-- 2026-11-23 database snapshot. Confirm the live schema before adapting it.
--
-- Required gates before starting the migration process:
-- 1. Take and verify a complete database backup.
-- 2. Review the live ownership audit and transaction-to-function mapping.
-- 3. Apply only explicitly approved mappings in a separate reviewed change.
--    Do not infer a mapping from transaction_function_name.
-- 4. Confirm the existing FK names in information_schema. The DROP statements
--    below match the dated snapshot and may not match the live database.
--
-- This file contains no data repair or transaction updates. MySQL/MariaDB DDL
-- implicitly commits, so a backup and verified mapping are mandatory.
-- Execute Phase A only after approval, then stop and apply the reviewed source
-- mapping. Do not execute Phase B until both ownership mismatch counts and
-- missing-reference counts are zero, including soft-deleted transactions.

-- Confirm engines and column types before considering the DDL.
SELECT VERSION() AS server_version;

SELECT TABLE_NAME, ENGINE
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('persons', 'transactions', 'transaction_functions', 'default_functions');

SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND (
    (TABLE_NAME = 'persons' AND COLUMN_NAME IN ('id', 'user_id'))
    OR (TABLE_NAME = 'transaction_functions' AND COLUMN_NAME IN ('id', 'user_id'))
    OR (TABLE_NAME = 'transactions' AND COLUMN_NAME IN ('id', 'user_id', 'person_id', 'transaction_function_id'))
    OR (TABLE_NAME = 'default_functions' AND COLUMN_NAME = 'id')
  )
ORDER BY TABLE_NAME, ORDINAL_POSITION;

SELECT
    t.id AS transaction_id,
    t.user_id AS transaction_owner_id,
    t.person_id,
    p.user_id AS person_owner_id,
    t.transaction_function_id,
    tf.user_id AS function_owner_id,
    tf.function_name AS linked_function_name,
    t.transaction_function_name AS saved_function_name,
    t.transaction_date,
    t.type,
    t.amount,
    t.is_deleted
FROM transactions t
LEFT JOIN persons p ON p.id = t.person_id
LEFT JOIN transaction_functions tf ON tf.id = t.transaction_function_id
WHERE t.user_id <> p.user_id
   OR t.user_id <> tf.user_id
   OR p.id IS NULL
   OR tf.id IS NULL
ORDER BY t.user_id, t.id;

SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'transactions'
  AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION;

-- PHASE A: schema expansion only. Stop after this statement so the separately
-- reviewed mapping can set default_function_id and clear default IDs from the
-- personal-function column.
ALTER TABLE transactions
    ADD COLUMN default_function_id BIGINT UNSIGNED NULL AFTER transaction_function_id,
    MODIFY COLUMN transaction_function_id BIGINT UNSIGNED NULL;

-- STOP. Apply only the reviewed mapping, then rerun the ownership/missing-
-- reference audits. Continue with Phase B only if all audit rows are resolved.

-- PHASE B: ownership constraints.
ALTER TABLE persons
    ADD UNIQUE KEY uq_person_id_user_id (id, user_id);

ALTER TABLE transaction_functions
    ADD UNIQUE KEY uq_transaction_function_id_user_id (id, user_id);

ALTER TABLE transactions
    ADD KEY idx_transactions_person_owner (person_id, user_id),
    ADD KEY idx_transactions_function_owner (transaction_function_id, user_id),
    ADD KEY idx_transactions_default_function (default_function_id);

-- Snapshot FK names; verify these against the live KEY_COLUMN_USAGE result.
ALTER TABLE transactions
    DROP FOREIGN KEY fk_transactions_person,
    DROP FOREIGN KEY transactions_ibfk_2,
    DROP FOREIGN KEY fk_transactions_function,
    DROP FOREIGN KEY transactions_ibfk_3;

ALTER TABLE transactions
    ADD CONSTRAINT fk_transactions_person_owner
        FOREIGN KEY (person_id, user_id)
        REFERENCES persons (id, user_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT fk_transactions_function_owner
        FOREIGN KEY (transaction_function_id, user_id)
        REFERENCES transaction_functions (id, user_id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT fk_transactions_default_function
        FOREIGN KEY (default_function_id)
        REFERENCES default_functions (id)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT chk_transactions_single_function_source
        CHECK (
            (transaction_function_id IS NULL OR default_function_id IS NULL)
            AND (
                type <> 'INVEST'
                OR transaction_function_id IS NOT NULL
                OR default_function_id IS NOT NULL
            )
        );

-- Post-migration verification (must return zero rows).
SELECT t.id, t.user_id, p.user_id AS person_owner_id, tf.user_id AS function_owner_id
FROM transactions t
LEFT JOIN persons p ON p.id = t.person_id
LEFT JOIN transaction_functions tf ON tf.id = t.transaction_function_id
LEFT JOIN default_functions df ON df.id = t.default_function_id
WHERE t.user_id <> p.user_id
   OR (t.transaction_function_id IS NOT NULL AND t.user_id <> tf.user_id)
   OR (t.default_function_id IS NOT NULL AND df.id IS NULL)
   OR (t.transaction_function_id IS NOT NULL AND t.default_function_id IS NOT NULL)
   OR p.id IS NULL
   OR (t.transaction_function_id IS NOT NULL AND tf.id IS NULL);
