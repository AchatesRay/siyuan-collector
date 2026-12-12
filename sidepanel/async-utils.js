(function () {
  /**
   * 固定并发地处理一组任务：保持结果顺序，避免 Promise.all 一次打出上百个请求。
   * @param {Array} items
   * @param {number} limit 同时进行的任务数
   * @param {(item:any, index:number)=>Promise<any>} worker
   */
  async function mapLimit(items, limit, worker) {
    const list = Array.from(items || []);
    const results = new Array(list.length);
    const width = Math.max(1, Math.min(Number(limit) || 1, list.length || 1));
    let next = 0;

    async function lane() {
      while (next < list.length) {
        const index = next++;
        results[index] = await worker(list[index], index);
      }
    }

    await Promise.all(Array.from({ length: width }, () => lane()));
    return results;
  }

  globalThis.WebCollectorAsync = { mapLimit };
})();
