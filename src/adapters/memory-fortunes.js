'use strict';

function createMemoryFortuneRepository(initial = []) {
  const items = [...initial];
  return {
    async random() {
      if (items.length === 0) throw new Error('no fortunes available');
      return items[Math.floor(Math.random() * items.length)];
    },
    async add(text) {
      items.push(text);
      return text;
    },
    async count() {
      return items.length;
    },
  };
}

module.exports = { createMemoryFortuneRepository };
