import javax.tools.JavaCompiler;
import javax.tools.ToolProvider;
import java.io.File;
import java.lang.reflect.Method;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 编译 axp-android-host 的 core + conformance/integrity/src + platform/SignaturePolicy.java，
 * 并运行 IntegrityMain（I 套件：摘要固定 / pinned 验签 / 审计链）。
 * 与 ConformanceRunner（C 套件）编译源集互不干扰。
 * 不需要 Android SDK / Gradle / 第三方依赖；只需带 jdk.compiler 的 JDK/JRE 11+。
 * 用法：java axp-android-host/conformance/IntegrityRunner.java [fixtures绝对路径] [hostRoot]
 */
public class IntegrityRunner {
    public static void main(String[] args) throws Exception {
        File root;
        if (args.length > 1) root = new File(args[1]).getAbsoluteFile();
        else if (new File("app/src/main/java/dev/axp/host/core").exists()) root = new File(".").getAbsoluteFile();
        else if (new File("axp-android-host/app/src/main/java/dev/axp/host/core").exists()) root = new File("axp-android-host").getAbsoluteFile();
        else root = new File(".").getAbsoluteFile();

        File core = new File(root, "app/src/main/java/dev/axp/host/core");
        File integ = new File(root, "conformance/integrity/src/dev/axp/host/integrity");
        File sigPolicy = new File(root, "app/src/main/java/dev/axp/host/platform/SignaturePolicy.java");
        File out = new File(root, "conformance/out-integrity");
        if (!out.exists()) out.mkdirs();
        for (File f : out.listFiles() == null ? new File[0] : out.listFiles()) if (f.isFile()) f.delete();

        List<String> src = new ArrayList<String>();
        collect(core, src);
        collect(integ, src);
        // platform 目录含依赖 android.* 的实现，不能整体纳入；只编译纯 java.* 的验签策略
        if (sigPolicy.exists()) src.add(sigPolicy.getPath());

        JavaCompiler jc = ToolProvider.getSystemJavaCompiler();
        if (jc == null) throw new IllegalStateException("jdk.compiler unavailable (need JDK 11+, not bare JRE)");
        List<String> cmd = new ArrayList<String>(Arrays.asList("-d", out.getPath(), "--release", "8"));
        for (String p : src) cmd.add(p);
        System.out.println("compiling " + src.size() + " java sources with --release 8 ...");
        int r = jc.run(null, System.out, System.err, cmd.toArray(new String[0]));
        if (r != 0) {
            System.err.println("--release 8 unsupported on this JDK build; retrying at platform default ...");
            cmd = new ArrayList<String>(Arrays.asList("-d", out.getPath()));
            for (String p : src) cmd.add(p);
            r = jc.run(null, System.out, System.err, cmd.toArray(new String[0]));
            if (r != 0) { System.err.println("COMPILE FAILED"); System.exit(2); }
        }
        System.out.println("COMPILE OK\n");

        String fix = args.length > 0 ? args[0]
            : new File(root, "../axp-spec/axp/test/fixtures").getAbsolutePath();
        try (URLClassLoader cl = new URLClassLoader(new URL[]{out.toURI().toURL()}, IntegrityRunner.class.getClassLoader())) {
            Class<?> k = Class.forName("dev.axp.host.integrity.IntegrityMain", true, cl);
            Method m = k.getMethod("main", String[].class);
            m.invoke(null, (Object) new String[]{fix});
        } catch (java.lang.reflect.InvocationTargetException e) {
            Throwable t = e.getCause();
            System.err.println("INTEGRITY FAILED: " + (t == null ? e.toString() : t.toString()));
            System.exit(1);
        }
    }

    static void collect(File dir, List<String> out) {
        File[] fs = dir.listFiles(); if (fs == null) return;
        for (File f : fs) { if (f.isDirectory()) collect(f, out); else if (f.getName().endsWith(".java")) out.add(f.getPath()); }
    }
}
