const mongoose = require('mongoose');

module.exports = mongoose.model('Counter', new mongoose.Schema({ _id: String, seq: Number }));