# Preserve Capacitor plugin annotations and reflection entrypoints
-keepattributes *Annotation*,RuntimeVisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Keep all Capacitor annotations, plugin metadata, and methods invoked via bridge reflection
-keep class com.getcapacitor.annotation.** { *; }
-keep class com.getcapacitor.PluginHandle { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class * extends com.getcapacitor.Plugin {
    <init>();
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Keep Veena app components, widgets, and JS bridge hooks cleanly
-keep class com.veena.music.MainActivity { *; }
-keep class com.veena.music.MediaNotificationPlugin { *; }
-keep class com.veena.music.MediaPlaybackService { *; }
-keep class com.veena.music.widget.** { *; }

-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve AndroidX Media / MediaSession parcelables and callbacks
-keep class android.support.v4.media.** { *; }
-dontwarn android.support.v4.media.**
-keep class androidx.media.** { *; }
-dontwarn androidx.media.**

-keep class org.vosk.** { *; }
-keep class com.sun.jna.** { *; }
-dontwarn java.awt.**
-dontwarn javax.swing.**
