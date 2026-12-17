/* 自定义 Jest sequencer：按 SEQ_ORDER（逗号分隔的文件名子串）排序，未列出的排在最后。
 * 用途：定向验证 b33c 套件的 env 还原是否与执行顺序无关。 */
const Sequencer = require('/workspace/b33c-verify/repo/node_modules/@jest/test-sequencer').default;

class CustomSequencer extends Sequencer {
  sort(tests) {
    const order = (process.env.SEQ_ORDER || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rank = (path) => {
      const idx = order.findIndex((needle) => path.includes(needle));
      return idx === -1 ? 1000 : idx;
    };
    return [...tests].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
  }
}

module.exports = CustomSequencer;
