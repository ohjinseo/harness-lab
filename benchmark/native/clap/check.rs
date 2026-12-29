use clap::{error::ErrorKind, Command};

fn cli(ignore: bool) -> Command {
    Command::new("app").ignore_errors(ignore).subcommand(
        Command::new("inner")
            .version("1.0")
            .subcommand(Command::new("leaf").version("1.2")),
    )
}

#[test]
fn long_help() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner", "--help"])
            .unwrap_err()
            .kind(),
        ErrorKind::DisplayHelp
    );
}
#[test]
fn short_help() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner", "-h"])
            .unwrap_err()
            .kind(),
        ErrorKind::DisplayHelp
    );
}
#[test]
fn deep_help() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner", "leaf", "--help"])
            .unwrap_err()
            .kind(),
        ErrorKind::DisplayHelp
    );
}
#[test]
fn long_version() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner", "--version"])
            .unwrap_err()
            .kind(),
        ErrorKind::DisplayVersion
    );
}
#[test]
fn short_version() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner", "-V"])
            .unwrap_err()
            .kind(),
        ErrorKind::DisplayVersion
    );
}
#[test]
fn tolerant() {
    assert!(cli(true)
        .try_get_matches_from(["app", "inner", "--unknown"])
        .is_ok());
}
#[test]
fn strict() {
    assert_eq!(
        cli(false)
            .try_get_matches_from(["app", "inner", "--unknown"])
            .unwrap_err()
            .kind(),
        ErrorKind::UnknownArgument
    );
}
#[test]
fn valid() {
    assert_eq!(
        cli(true)
            .try_get_matches_from(["app", "inner"])
            .unwrap()
            .subcommand_name(),
        Some("inner")
    );
}
