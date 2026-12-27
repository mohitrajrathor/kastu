import '@testing-library/jest-dom'

// jsdom has no canvas implementation; the waveform simply skips drawing.
HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
