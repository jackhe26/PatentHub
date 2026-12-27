// word-extractor 的子模块没有类型声明（我们只用到 OLE 提取器和内存读取器）
declare module 'word-extractor/lib/word-ole-extractor.js' {
  const WordOleExtractor: any
  export default WordOleExtractor
}

declare module 'word-extractor/lib/buffer-reader.js' {
  const BufferReader: any
  export default BufferReader
}
