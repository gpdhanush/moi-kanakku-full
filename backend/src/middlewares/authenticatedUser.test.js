const assert = require('assert');
const { bindAuthenticatedUser } = require('./authenticatedUser');

function invoke(req) {
    let response;
    bindAuthenticatedUser(req, {
        status(statusCode) {
            response = { statusCode };
            return this;
        },
        json(body) {
            response.body = body;
            return response;
        },
    }, () => {
        response = { statusCode: 200, body: req.body, authenticatedUserId: req.authenticatedUserId };
    });
    return response;
}

function testBindsTheServerAuthenticatedOwner() {
    const response = invoke({
        user: { userId: 2 },
        body: { personId: 10 },
    });

    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.body.userId, 2);
    assert.strictEqual(response.authenticatedUserId, '2');
}

function testRejectsAnotherOwnersTopLevelId() {
    const response = invoke({
        user: { userId: 2 },
        body: { userId: 3 },
    });

    assert.strictEqual(response.statusCode, 403);
}

function testRejectsAnotherOwnersBulkRow() {
    const response = invoke({
        user: { userId: 2 },
        body: { transactions: [{ userId: 2 }, { userId: 3 }] },
    });

    assert.strictEqual(response.statusCode, 403);
}

testBindsTheServerAuthenticatedOwner();
testRejectsAnotherOwnersTopLevelId();
testRejectsAnotherOwnersBulkRow();
console.log('authenticatedUser.test.js: all assertions passed');
