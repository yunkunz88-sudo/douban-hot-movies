'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** 用户配置存储（JSON 文件，原子写，读取失败回退默认值） */
function createConfigStore({ filePath, defaults = {} }) {
  let data = { ...defaults };

  function load() {
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        data = { ...defaults, ...parsed };
      }
    } catch {
      data = { ...defaults };
    }
    return { ...data };
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, filePath);
      return true;
    } catch {
      return false;
    }
  }

  load();

  return {
    get(key) {
      return key === undefined ? { ...data } : data[key];
    },
    set(key, value) {
      data[key] = value;
      return save();
    },
    update(patch) {
      data = { ...data, ...patch };
      return save();
    },
    reload: load,
  };
}

module.exports = { createConfigStore };
