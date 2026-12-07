use anchor_lang_idl::build::IdlBuilder;
use std::{env, error::Error, path::PathBuf};

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = env::args().skip(1);
    let program = PathBuf::from(args.next().ok_or("expected program directory")?).canonicalize()?;
    if args.next().is_some() { return Err("expected only a program directory".into()); }
    // The generator's 0.1.4 toolchain override is malformed; inherit cargo's PATH
    // instead. Unlike Anchor CLI 0.30, the official library does not force the
    // removed nightly proc_macro SourceFile API via procmacro2_semver_exempt.
    env::remove_var("RUSTUP_TOOLCHAIN");
    let idl = IdlBuilder::new().program_path(program)
        .cargo_args(vec!["--locked".into()]).build()?;
    println!("{}", serde_json::to_string_pretty(&idl)?);
    Ok(())
}
