import { describe, expect, test } from 'bun:test';
import { BoardAvatarLayer } from '../src/lib/agents/board-avatar-layer';
import { MatchReviewError } from '../src/lib/agents/match-review';

const summary = (tableId = '501', resolvedAtMicros = '1795730000000000') => ({ tableId, resolvedAtMicros });
const recording = (tableId = '501') => ({ result:summary(tableId), rows:null });
const missing = () => { throw new MatchReviewError('not-found','Waiting for archive'); };
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
// Exercise the actual asynchronous controller without starting its WebGL renderer.
function controller(loadMatch: (...args: any[]) => Promise<any>) {
  const board: any = Object.create(BoardAvatarLayer.prototype);
  Object.assign(board, { reviewFeed:{ loadMatch }, reviewMatches:[], reviewLoadVersion:0,
    reviewMode:'completed', renderMatchList() {}, renderMatchDetails() {} });
  return board;
}
describe('map selected match recovery', () => {
  test('a late exact archive index retries a selected missing detail once', async () => {
    let reads = 0;
    const board = controller(async () => { if (++reads === 1) return missing(); return recording(); });
    await board.loadReviewedMatch('501');
    expect(board.reviewLoadCode).toBe('not-found');
    board.reviewMatches = [summary()]; board.retryIndexedMatch(); await flush();
    expect(reads).toBe(2); expect(board.reviewedRecording?.result.tableId).toBe('501');
    board.retryIndexedMatch(); await flush(); expect(reads).toBe(2);
  });
  test('an index arriving during a missing detail read is noticed when that read finishes', async () => {
    let rejectFirst!: (error: Error) => void, reads = 0;
    const board = controller(async () => ++reads === 1 ? new Promise((_,reject) => { rejectFirst = reject; }) : recording());
    const pending = board.loadReviewedMatch('501');
    board.reviewMatches = [summary()]; board.retryIndexedMatch(); expect(reads).toBe(1);
    rejectFirst(new MatchReviewError('not-found','Waiting for archive')); await pending; await flush();
    expect(reads).toBe(2); expect(board.reviewedRecording?.result.tableId).toBe('501');
  });
  test('a mismatched exact link never silently opens the index timestamp', async () => {
    const requested: any[] = [];
    const board = controller(async (...args) => { requested.push(args); return missing(); });
    board.reviewMatches = [summary()];
    await board.loadReviewedMatch('501','1795700000000000'); board.retryIndexedMatch(); await flush();
    expect(requested).toEqual([['501','1795700000000000']]);
    expect(board.reviewedRecording).toBeUndefined();
  });
  test('retry is bounded and an old response cannot replace another selected match', async () => {
    let reads = 0;
    const board = controller(async () => { reads++; return missing(); });
    board.reviewMatches = [summary()]; await board.loadReviewedMatch('501'); await flush();
    for (let i=0; i<5; i++) board.retryIndexedMatch(); await flush(); expect(reads).toBe(2);
    let finish!: (value:any) => void;
    board.reviewFeed.loadMatch = async (id: string) => id === '501' ? new Promise(resolve => { finish = resolve; }) : recording(id);
    const older = board.loadReviewedMatch('501'); await board.loadReviewedMatch('502'); finish(recording('501')); await older;
    expect(board.reviewedRecording.result.tableId).toBe('502');
  });
});
