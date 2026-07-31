import type { Result } from '../types/domain.js';

export interface Source<Req, Res> {
  readonly name: string;
  readonly enabled: boolean;
  fetch(req: Req): Promise<Result<Res>>;
}
