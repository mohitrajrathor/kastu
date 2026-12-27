import '@testing-library/jest-dom'

// jsdom has no canvas implementation; the waveform simply skips drawing.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']

// jsdom doesn't implement scrolling; route changes call it.
window.scrollTo = (() => undefined) as typeof window.scrollTo
