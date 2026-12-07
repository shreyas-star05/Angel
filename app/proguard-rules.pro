# Minify is off. If it is ever turned on, keep the methods the web page calls.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
