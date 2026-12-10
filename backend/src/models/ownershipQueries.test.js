const assert = require('assert');
const Module = require('module');
const db = { query: async () => [[], []] };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === '../config/database') return db;
    return originalLoad.call(this, request, parent, isMain);
};
const Transactions = require('./transactions');
const Defaults = require('./defaults');
const Persons = require('./moiPersons');
const TransactionFunctions = require('./transactionFunctions');
Module._load = originalLoad;

async function withQueryStub(implementation, run) {
    const originalQuery = db.query;
    db.query = implementation;
    try {
        await run();
    } finally {
        db.query = originalQuery;
    }
}

async function testTransactionListScopesEveryJoinToItsOwner() {
    const statements = [];
    await withQueryStub(async (sql, params) => {
        statements.push({ sql, params });
        if (sql.includes('COUNT(*) AS total')) {
            return [[{ total: 0 }], []];
        }
        return [[], []];
    }, async () => {
        const result = await Transactions.readAll('2', { limit: 10, offset: 0 });
        assert.deepStrictEqual(result, { rows: [], total: 0 });
    });

    const listSql = statements[1].sql;
    assert.match(listSql, /t\.user_id = \?/);
    assert.match(listSql, /p\.user_id = t\.user_id/);
    assert.match(listSql, /tf\.user_id = t\.user_id/);
    assert.match(listSql, /t\.default_function_id = df\.id/);
    assert.match(listSql, /LEFT JOIN persons p/);
    assert.doesNotMatch(listSql, /t\.transaction_function_id IS NULL OR tf\.id IS NOT NULL/);
    assert.doesNotMatch(listSql, /t\.default_function_id IS NULL OR df\.id IS NOT NULL/);
    assert.deepStrictEqual(statements[0].params, [2]);
}

async function testTotalsIncludeLegacyRowsWithNullDeletionFlag() {
    let statement;
    await withQueryStub(async (sql) => {
        statement = sql;
        return [[{
            invest_amount: 0,
            return_amount: 0,
            invest_things: 0,
            return_things: 0,
            total_members: 0,
            invest_members: 0,
            return_members: 0,
        }], []];
    }, async () => {
        await Defaults.totalAmount('2');
    });

    assert.ok(statement.includes('is_deleted = 0 OR is_deleted IS NULL'));
}

async function testTransactionMutationCannotChangeOwner() {
    let updateStatement;
    await withQueryStub(async (sql, params) => {
        updateStatement = { sql, params };
        return [{ affectedRows: 1, changedRows: 1 }, []];
    }, async () => {
        const result = await Transactions.update('77', '2', {
            transactionDate: '2026-01-01',
            type: 'RETURN',
            amount: 25,
        });
        assert.strictEqual(result, true);
    });

    assert.match(updateStatement.sql, /WHERE id = \? AND user_id = \?/);
    assert.doesNotMatch(updateStatement.sql.split(/WHERE/i)[0], /user_id\s*=/i);
    assert.deepStrictEqual(updateStatement.params.slice(-2), [77, 2]);
}

async function testTransactionDeleteIsOwnerScoped() {
    let deleteStatement;
    await withQueryStub(async (sql, params) => {
        deleteStatement = { sql, params };
        return [{ affectedRows: 1, changedRows: 1 }, []];
    }, async () => {
        assert.strictEqual(await Transactions.delete('77', '2'), true);
    });

    assert.match(deleteStatement.sql, /WHERE id = \? AND user_id = \?/);
    assert.deepStrictEqual(deleteStatement.params, [77, 2]);
}

async function testPersonAndFunctionReadsAreOwnerScoped() {
    const statements = [];
    await withQueryStub(async (sql, params) => {
        statements.push({ sql, params });
        return [[], []];
    }, async () => {
        assert.strictEqual(await Persons.readByIdForUser('10', '2'), null);
        assert.strictEqual(await TransactionFunctions.readByIdForUser('20', '2'), null);
    });

    assert.match(statements[0].sql, /id = \? AND user_id = \?/);
    assert.match(statements[1].sql, /id = \? AND user_id = \?/);
    assert.deepStrictEqual(statements[0].params, [10, 2]);
    assert.deepStrictEqual(statements[1].params, [20, 2]);
}

async function testPersonDeleteCannotCascadeAnotherOwnersTransactions() {
    const statements = [];
    let queryCount = 0;
    await withQueryStub(async (sql, params) => {
        statements.push({ sql, params });
        queryCount += 1;
        return queryCount === 1
            ? [{ affectedRows: 0 }, []]
            : [[{ found: 1 }], []];
    }, async () => {
        const result = await Persons.delete('10', '2');
        assert.strictEqual(result.blockedByForeignTransactions, true);
    });

    assert.match(statements[0].sql, /NOT EXISTS/);
    assert.match(statements[0].sql, /t\.user_id <> persons\.user_id/);
    assert.deepStrictEqual(statements[0].params, [10, 2]);
    assert.deepStrictEqual(statements[1].params, [10, 2]);
}

async function main() {
    await testTransactionListScopesEveryJoinToItsOwner();
    await testTotalsIncludeLegacyRowsWithNullDeletionFlag();
    await testTransactionMutationCannotChangeOwner();
    await testTransactionDeleteIsOwnerScoped();
    await testPersonAndFunctionReadsAreOwnerScoped();
    await testPersonDeleteCannotCascadeAnotherOwnersTransactions();
    console.log('ownershipQueries.test.js: all assertions passed');
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
