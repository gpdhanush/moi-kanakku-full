-- DRAFT ONLY. Do not run against production.
-- This schema draft targets the BIGINT UNSIGNED/InnoDB structure in the
-- 2026-11-23 database snapshot. Confirm the live schema before adapting it.
-- In phpMyAdmin, select the application database before running any statement.
-- Verify with SELECT DATABASE(); the backend logs identify
-- `floatwal_moi_kanakku_db`. Metadata checks below use SHOW, not
-- information_schema, which may be inaccessible to the hosting DB user.
-- Run only the read-only preflight/audit statements until every approval gate
-- below is satisfied; do not execute this entire draft as one script.
--
-- Required gates before starting the migration process:
-- 1. Take and verify a complete database backup.
-- 2. Review the live ownership audit and transaction-to-function mapping.
-- 3. Apply only explicitly approved mappings in a separate reviewed change.
--    Do not infer a mapping from transaction_function_name.
-- 4. Confirm existing FK names with SHOW CREATE TABLE. The DROP statements
--    below match the dated snapshot and may not match the live database.
--
-- This file contains no data repair or transaction updates. MySQL/MariaDB DDL
-- implicitly commits, so a backup and verified mapping are mandatory.
-- Execute Phase A only after approval, then stop and apply the reviewed source
-- mapping. Do not execute Phase B until both ownership mismatch counts and
-- missing-reference counts are zero, including soft-deleted transactions.

-- Confirm engines and column types before considering the DDL.
SELECT VERSION() AS server_version;

SHOW TABLE STATUS
WHERE Name IN ('persons', 'transactions', 'transaction_functions', 'default_functions');

SHOW COLUMNS FROM persons;
SHOW COLUMNS FROM transactions;
SHOW COLUMNS FROM transactions LIKE 'default_function_id';
SHOW COLUMNS FROM transaction_functions;
SHOW COLUMNS FROM default_functions;

SHOW CREATE TABLE persons;
SHOW CREATE TABLE transactions;
SHOW CREATE TABLE transaction_functions;
SHOW CREATE TABLE default_functions;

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
FROM `floatwal_moi_kanakku_db`.`transactions` t
LEFT JOIN `floatwal_moi_kanakku_db`.`persons` p ON p.id = t.person_id
LEFT JOIN `floatwal_moi_kanakku_db`.`transaction_functions` tf
    ON tf.id = t.transaction_function_id
WHERE t.user_id <> p.user_id
   OR t.user_id <> tf.user_id
   OR p.id IS NULL
   OR tf.id IS NULL
ORDER BY t.user_id, t.id;

-- PHASE A: `default_function_id` already exists in the target database
-- (re-adding it causes MySQL error 1060). Verify its type above, then modify
-- only the existing personal-function column. Stop after this statement so the
-- separately reviewed mapping can be applied.
ALTER TABLE transactions
    MODIFY COLUMN transaction_function_id BIGINT UNSIGNED NULL;

-- STOP. Apply only the reviewed mapping, then rerun the ownership/missing-
-- reference audits. Continue with Phase B only if all audit rows are resolved.

-- PHASE B: ownership constraints.
-- Inspect these names before adding indexes. If a name already exists, verify
-- Non_unique and Column_name/Seq_in_index; skip only an exact matching index.
-- Do not drop or rename an index just to make the ALTER succeed.
SHOW INDEX FROM persons
WHERE Key_name = 'uq_person_id_user_id';

SHOW INDEX FROM transaction_functions
WHERE Key_name = 'uq_transaction_function_id_user_id';

SHOW INDEX FROM transactions
WHERE Key_name IN (
    'idx_transactions_person_owner',
    'idx_transactions_function_owner',
    'idx_transactions_default_function'
);

-- Already present in the target database: SHOW INDEX confirmed this is a
-- unique index on (id, user_id). Do not execute the ADD again.
-- ALTER TABLE persons
--     ADD UNIQUE KEY uq_person_id_user_id (id, user_id);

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
FROM `floatwal_moi_kanakku_db`.`transactions` t
LEFT JOIN `floatwal_moi_kanakku_db`.`persons` p ON p.id = t.person_id
LEFT JOIN `floatwal_moi_kanakku_db`.`transaction_functions` tf
    ON tf.id = t.transaction_function_id
LEFT JOIN `floatwal_moi_kanakku_db`.`default_functions` df
    ON df.id = t.default_function_id
WHERE t.user_id <> p.user_id
   OR (t.transaction_function_id IS NOT NULL AND t.user_id <> tf.user_id)
   OR (t.default_function_id IS NOT NULL AND df.id IS NULL)
   OR (t.transaction_function_id IS NOT NULL AND t.default_function_id IS NOT NULL)
   OR p.id IS NULL
   OR (t.transaction_function_id IS NOT NULL AND tf.id IS NULL);
