/** Shared by the WebGL application tree and its flat fallback. */
export interface TreeFruit {
  name: string
  initial: string
  color: string
  /** formatted time, e.g. "2h 14m" */
  time: string
  /** this app's time relative to the employee's most used app (0–1] */
  share: number
}

export interface TreePerson {
  initials: string
  name: string
  sub: string
  color: string
  /** live state from today's attendance; null when it could not be read */
  state: 'WORKING' | 'ON_BREAK' | 'OFF' | null
}

/** Where fruits hang, most used first: [x, y, z] in the 3D tree and [left %, top %] in the flat tree. */
export const FRUIT_SPOTS: { pos3: [number, number, number]; pos2: [number, number] }[] = [
  { pos3: [-6.2, 8.7, 2.2], pos2: [17, 30] },
  { pos3: [-7.3, 4.9, 2.6], pos2: [11, 62] },
  { pos3: [1.3, 9.5, 2.4], pos2: [56, 24] },
  { pos3: [5.0, 4.6, 2.7], pos2: [76, 64] },
  { pos3: [-3.7, 9.6, 2.3], pos2: [32, 22] },
  { pos3: [3.8, 9.5, 2.3], pos2: [70, 24] },
  { pos3: [-5.0, 4.6, 2.7], pos2: [24, 64] },
  { pos3: [7.3, 4.9, 2.6], pos2: [89, 62] },
  { pos3: [-1.3, 9.4, 2.4], pos2: [44, 26] },
  { pos3: [6.2, 8.7, 2.2], pos2: [83, 30] },
  { pos3: [-2.75, 5.0, 2.8], pos2: [37, 60] },
  { pos3: [2.75, 5.0, 2.8], pos2: [63, 60] },
]
