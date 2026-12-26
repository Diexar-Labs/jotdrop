# ONNX Runtime (the open version's text reader) makes its Java objects from native code, by name, and brings no rule for that.
-keep class ai.onnxruntime.** {
  *;
}
