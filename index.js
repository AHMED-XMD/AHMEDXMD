// ============================================================
// AHMED XMD — index.js
// ============================================================
const express = require('express');
const app = express();
const port = process.env.PORT || 8000;
const bodyParser = require('body-parser');
const cors = require('cors');

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

const path = require('path');
app.use('/audio', express.static(path.join(__dirname, 'audio')));

const pairRouter = require('./main');
const { sessionAccessPolicy } = require('./lib/session-access-policy');
app.use('/', sessionAccessPolicy(), pairRouter);

app.listen(port, () => {
    console.log(`🚀 Server running on port ${port}`);
});

module.exports = app;
