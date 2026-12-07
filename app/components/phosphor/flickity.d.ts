declare module "flickity" {
  interface Slide {
    target: number;
    cells: { element: HTMLElement }[];
  }
  export default class Flickity {
    constructor(el: Element, opts?: Record<string, unknown>);
    x: number;
    slides: Slide[];
    cells: unknown[];
    selectedIndex: number;
    select(i: number): void;
    on(ev: string, fn: (...a: unknown[]) => void): void;
    destroy(): void;
  }
}
