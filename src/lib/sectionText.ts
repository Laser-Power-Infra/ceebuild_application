/** Readable name of a pipe section saved as its key ("GIPIPEDIA115OUTER100NB(MEDIUM/CLASSB:45)"); any other name is unchanged. */
export function sectionText(name: string): string {
  const m = /^(GI|MS)\s*PIPE\s*DIA\s*(\d+)\s*OUTER\s*(\d+)\s*NB(?:\s*\(([A-Z]+))?/i.exec(name.trim());
  return m ? `${m[1].toUpperCase()} pipe ${m[3]} NB (OD ${m[2]}${m[4] ? `, ${m[4].toLowerCase()}` : ''})` : name;
}
