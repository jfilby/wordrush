export type CorpusClue = {
  text: string;
  difficulty: number;
  category: string;
};

export type CrosswordEntry = {
  answer: string;
  familiarity: number;
  frequency: number;
  clues: CorpusClue[];
};

export type CrosswordCorpus = {
  version: number;
  entries: ReadonlyMap<string, CrosswordEntry>;
  byLength: ReadonlyMap<number, readonly string[]>;
};
