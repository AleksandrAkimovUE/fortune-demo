'use strict';

function createMemoryVisitCounter() {
  let visits = 0;
  return {
    async increment() {
      visits += 1;
      return visits;
    },
    async current() {
      return visits;
    },
  };
}

module.exports = { createMemoryVisitCounter };
