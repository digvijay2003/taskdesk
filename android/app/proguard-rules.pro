# kotlinx.serialization: keep the generated serializers of the API models.
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class dev.taskdesk.mobile.api.** { *** Companion; }
-keepclasseswithmembers class dev.taskdesk.mobile.api.** { kotlinx.serialization.KSerializer serializer(...); }
-keepclassmembers class dev.taskdesk.mobile.vault.** { *** Companion; }
-keepclasseswithmembers class dev.taskdesk.mobile.vault.** { kotlinx.serialization.KSerializer serializer(...); }
-keepclassmembers class dev.taskdesk.mobile.secure.** { *** Companion; }
-keepclasseswithmembers class dev.taskdesk.mobile.secure.** { kotlinx.serialization.KSerializer serializer(...); }
# The 1Password WebView's bridge.
-keepclassmembers class * { @android.webkit.JavascriptInterface <methods>; }
# The Dreamshift network (MeshNode.kt): gomobile's bridge is called from native code by name, and the node's answer.
-keep class go.** { *; }
-keep class dev.taskdesk.mesh.** { *; }
-keepclassmembers class dev.taskdesk.mobile.MeshNode$Running { *** Companion; }
-keepclasseswithmembers class dev.taskdesk.mobile.MeshNode$Running { kotlinx.serialization.KSerializer serializer(...); }
