//! Embeds the compiled frontend (web/, produced by `npm run build` in frontend/) into the binary.
//! Vite names files by content hash, so the asset table is generated instead of written by hand.

use std::path::Path;
use std::{env, fs};

fn walk(dir: &Path, root: &Path, out: &mut String) {
    let mut entries: Vec<_> = fs::read_dir(dir).expect("read web/").map(|e| e.unwrap().path()).collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            walk(&path, root, out);
            continue;
        }
        let rel = path.strip_prefix(root).unwrap().to_str().expect("UTF-8 asset name").replace('\\', "/");
        let ctype = match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
            "html" => "text/html; charset=utf-8",
            "js" => "text/javascript; charset=utf-8",
            "css" => "text/css; charset=utf-8",
            "svg" => "image/svg+xml",
            "woff2" => "font/woff2",
            other => panic!("web/{rel}: add a content type for .{other} in build.rs"),
        };
        let routes = match rel.as_str() {
            "index.html" => r#""/" | "/index.html""#.to_string(),
            "app.html" => r#""/app" | "/app/""#.to_string(),
            _ => format!("{:?}", format!("/static/{rel}")),
        };
        out.push_str(&format!("{routes} => (include_bytes!({:?}).as_slice(), {ctype:?}),\n", path.to_str().unwrap()));
    }
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=web");
    let root = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).join("web");
    assert!(root.join("app.html").exists(), "web/ is missing. Run `npm ci && npm run build` in frontend/ first.");
    let mut arms = String::new();
    walk(&root, &root, &mut arms);
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("assets.rs"), format!("match path {{\n{arms}_ => return None,\n}}")).unwrap();
}
