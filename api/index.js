// Vercel entry point: every request is rewritten here (see vercel.json)
// and handled by the same code that server.js runs locally.
const { handle } = require("../src/dusk-tea-waitlist/app");
module.exports = (req, res) => handle(req, res);
