const assert = require('assert');
const Module = require('module');
const fakeDb = { query: async () => [[], []] };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === '../config/database') return fakeDb;
    return originalLoad.call(this, request, parent, isMain);
};
const { controller } = require('./transactions');
const Model = require('../models/transactions');
const PersonModel = require('../models/moiPersons');
const FunctionModel = require('../models/transactionFunctions');
const DefaultModel = require('../models/moiDefaultFunctions');
const User = require('../models/user');
const AuditLogs = require('../models/auditLogs');
const cache = require('../utils/cache');
Module._load = originalLoad;

const targets = [Model, PersonModel, FunctionModel, DefaultModel, User, AuditLogs];
const originals = new Map();

function stub(target, name, implementation) {
    const key = `${targets.indexOf(target)}:${name}`;
    if (!originals.has(key)) originals.set(key, target[name]);
    target[name] = implementation;
}

function restoreStubs() {
    for (const [key, implementation] of originals) {
        const [targetIndex, name] = key.split(':');
        targets[Number(targetIndex)][name] = implementation;
    }
    originals.clear();
}

function responseRecorder() {
    return {
        statusCode: null,
        body: null,
        status(statusCode) {
            this.statusCode = statusCode;
            return this;
        },
        json(body) {
            this.body = body;
            return this;
        },
    };
}

function request(body = {}) {
    return {
        authenticatedUserId: '2',
        user: { userId: '2' },
        body,
        headers: {},
    };
}

function stubValidPersonAndUser() {
    stub(User, 'findById', async (userId) => ({ id: userId }));
    stub(PersonModel, 'readByIdForUser', async (personId, userId) => (
        personId === '10' && userId === '2' ? { id: '10', userId: '2' } : null
    ));
}

function stubCreatedTransaction() {
    stub(Model, 'create', async () => ({ insertId: '700' }));
    stub(Model, 'readById', async (id, userId) => ({
        id,
        userId,
        transactionFunctionId: '20',
    }));
    stub(AuditLogs, 'create', async () => undefined);
}

async function testOwnerCanCreateWithOwnPersonAndFunction() {
    let createdPayload;
    stubValidPersonAndUser();
    stubCreatedTransaction();
    stub(FunctionModel, 'readByIdForUser', async (id, userId) => (
        id === '20' && userId === '2'
            ? { id: '20', userId: '2', functionName: 'Owner function' }
            : null
    ));
    stub(Model, 'create', async (payload) => {
        createdPayload = payload;
        return { insertId: '700' };
    });

    const res = responseRecorder();
    await controller.createV2(request({
        personId: '10',
        transactionFunctionId: '20',
        functionSource: 'personal',
        transactionDate: '2026-01-01',
        type: 'INVEST',
        amount: 100,
    }), res);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(createdPayload.userId, '2');
    assert.strictEqual(createdPayload.personId, '10');
    assert.strictEqual(createdPayload.transactionFunctionId, '20');
    assert.strictEqual(createdPayload.defaultFunctionId, null);
    assert.strictEqual(createdPayload.transactionFunctionName, 'Owner function');
}

async function testOwnerCannotCreateWithAnotherOwnersPerson() {
    stubValidPersonAndUser();
    stubCreatedTransaction();
    let created = false;
    stub(Model, 'create', async () => {
        created = true;
        return { insertId: '700' };
    });

    const res = responseRecorder();
    await controller.createV2(request({
        personId: '99',
        transactionFunctionId: '20',
        functionSource: 'personal',
        transactionDate: '2026-01-01',
        type: 'INVEST',
    }), res);

    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(created, false);
}

async function testOwnerCannotCreateWithAnotherOwnersFunction() {
    stubValidPersonAndUser();
    stubCreatedTransaction();
    stub(FunctionModel, 'readByIdForUser', async () => null);
    let created = false;
    stub(Model, 'create', async () => {
        created = true;
        return { insertId: '700' };
    });

    const res = responseRecorder();
    await controller.createV2(request({
        personId: '10',
        transactionFunctionId: '99',
        functionSource: 'personal',
        transactionDate: '2026-01-01',
        type: 'INVEST',
    }), res);

    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(created, false);
}

async function testDefaultSourceAvoidsCollidingPersonalIdLookup() {
    let createdPayload;
    let personalLookup = false;
    stubValidPersonAndUser();
    stubCreatedTransaction();
    stub(DefaultModel, 'readById', async (id) => (
        id === '20' ? { id: '20', name: 'Global default' } : null
    ));
    stub(FunctionModel, 'readByIdForUser', async () => {
        personalLookup = true;
        return null;
    });
    stub(Model, 'create', async (payload) => {
        createdPayload = payload;
        return { insertId: '700' };
    });

    const res = responseRecorder();
    await controller.createV2(request({
        personId: '10',
        defaultFunctionId: '20',
        functionSource: 'default',
        transactionDate: '2026-01-01',
        type: 'INVEST',
    }), res);

    assert.strictEqual(res.statusCode, 201);
    assert.strictEqual(personalLookup, false);
    assert.strictEqual(createdPayload.transactionFunctionId, null);
    assert.strictEqual(createdPayload.defaultFunctionId, '20');
    assert.strictEqual(createdPayload.transactionFunctionName, 'Global default');
}

async function testCreateInvalidatesUserTotalsCache() {
    const deletedKeys = [];
    const originalCacheDel = cache.del;
    cache.del = (key) => {
        deletedKeys.push(key);
        return originalCacheDel.call(cache, key);
    };

    try {
        stubValidPersonAndUser();
        stubCreatedTransaction();

        const res = responseRecorder();
        await controller.createV2(request({
            personId: '10',
            transactionDate: '2026-01-01',
            type: 'RETURN',
            amount: 100,
        }), res);

        assert.strictEqual(res.statusCode, 201);
        assert.ok(deletedKeys.includes('user:totalAmount:2'));
    } finally {
        cache.del = originalCacheDel;
    }
}

async function testCrossOwnerTransactionIsNotVisibleOrMutable() {
    stub(Model, 'readById', async (_id, userId) => {
        assert.strictEqual(userId, '2');
        return null;
    });
    let updated = false;
    let deleted = false;
    stub(Model, 'update', async () => {
        updated = true;
        return true;
    });
    stub(Model, 'delete', async () => {
        deleted = true;
        return true;
    });

    const detailResponse = responseRecorder();
    await controller.detail(request({ transactionId: '99' }), detailResponse);
    assert.strictEqual(detailResponse.statusCode, 404);

    const updateResponse = responseRecorder();
    await controller.update(request({
        transactionId: '99',
        transactionDate: '2026-01-01',
        type: 'RETURN',
    }), updateResponse);
    assert.strictEqual(updateResponse.statusCode, 404);

    const deleteResponse = responseRecorder();
    await controller.delete(request({ transactionId: '99' }), deleteResponse);
    assert.strictEqual(deleteResponse.statusCode, 404);
    assert.strictEqual(updated, false);
    assert.strictEqual(deleted, false);
}

async function testReportsUseAuthenticatedOwner() {
    let queriedUserId;
    stub(User, 'findById', async (userId) => ({ id: userId }));
    stub(Model, 'getStats', async (userId) => {
        queriedUserId = userId;
        return { investTotal: 0, returnTotal: 0, netAmount: 0 };
    });

    const res = responseRecorder();
    await controller.getStats(request({ userId: '999' }), res);

    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(queriedUserId, '2');
}

async function main() {
    try {
        await testOwnerCanCreateWithOwnPersonAndFunction();
        restoreStubs();
        await testOwnerCannotCreateWithAnotherOwnersPerson();
        restoreStubs();
        await testOwnerCannotCreateWithAnotherOwnersFunction();
        restoreStubs();
        await testDefaultSourceAvoidsCollidingPersonalIdLookup();
        restoreStubs();
        await testCreateInvalidatesUserTotalsCache();
        restoreStubs();
        await testCrossOwnerTransactionIsNotVisibleOrMutable();
        restoreStubs();
        await testReportsUseAuthenticatedOwner();
        console.log('transactionsOwnership.test.js: all assertions passed');
    } finally {
        restoreStubs();
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
