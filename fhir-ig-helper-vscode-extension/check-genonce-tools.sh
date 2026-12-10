#!/usr/bin/env bash
# Check only by default. Installation requires --install; --run-genonce builds.
set -euo pipefail
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
install=false
build=false
jekyll_path=jekyll
node_executable=''
publisher_args=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --install) install=true; shift ;;
    --run-genonce) build=true; shift ;;
    --jekyll-path) jekyll_path="$2"; shift 2 ;;
    --node-executable) node_executable="$2"; shift 2 ;;
    --) shift; publisher_args=("$@"); break ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done
data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
install_root="$data_home/medcom-fhir-ig-helper"
export PATH="$HOME/.local/bin:$install_root/node/bin:${PATH:-}"
if [[ "$(uname -s)" == Darwin ]]; then
  for directory in /opt/homebrew/bin /usr/local/bin /opt/homebrew/opt/openjdk@21/bin /usr/local/opt/openjdk@21/bin; do
    if [[ -d "$directory" ]]; then export PATH="$directory:$PATH"; fi
  done
fi
resolve_jekyll() {
  if [[ "$jekyll_path" == jekyll && -x "$install_root/preview/bin/jekyll" ]]; then
    jekyll_path="$install_root/preview/bin/jekyll"
  fi
}
java_usable() {
  local version
  version="$(java -version 2>&1)" || return 1
  [[ "$version" =~ version\ \"([0-9]+) ]] && (( BASH_REMATCH[1] >= 17 ))
}
check_tools() {
  missing=()
  if ! java_usable; then missing+=('Java 17+'); fi
  if ! node --version >/dev/null 2>&1 || ! npm --version >/dev/null 2>&1 || ! sushi --version >/dev/null 2>&1; then
    missing+=('Node.js/npm/SUSHI')
  fi
  # A managed Jekyll launcher supplies its private Ruby and gems itself.
  if [[ "$jekyll_path" != "$install_root/preview/bin/jekyll" ]] &&
      { ! ruby --version >/dev/null 2>&1 || ! gem --version >/dev/null 2>&1 || ! bundle --version >/dev/null 2>&1; }; then missing+=('Ruby/RubyGems/Bundler'); fi
  if ! "$jekyll_path" --version >/dev/null 2>&1; then missing+=('Jekyll'); fi
  if ! curl --version >/dev/null 2>&1; then missing+=('curl'); fi
  if ! dot -V >/dev/null 2>&1; then missing+=('Graphviz'); fi
  if (( ${#missing[@]} )); then
    printf 'Missing or unusable genonce prerequisites: %s\n' "${missing[*]}"
    return 2
  fi
  echo 'genonce prerequisites are ready (Java, Node.js/npm/SUSHI, Ruby/Jekyll, curl, Graphviz).'
}
as_admin() {
  if [[ "$(id -u)" == 0 ]]; then "$@"; else sudo "$@"; fi
}
resolve_jekyll
if ! check_tools; then
  if ! $install; then exit 2; fi
  if ! java_usable || ! command -v curl >/dev/null 2>&1 || ! command -v dot >/dev/null 2>&1; then
    case "$(uname -s)" in
      Linux)
        if command -v apt-get >/dev/null 2>&1; then
          as_admin apt-get update
          as_admin apt-get install -y openjdk-17-jre-headless curl graphviz
        elif command -v dnf >/dev/null 2>&1; then
          as_admin dnf install -y java-21-openjdk-headless curl graphviz
        elif command -v pacman >/dev/null 2>&1; then
          as_admin pacman -S --needed --noconfirm jre21-openjdk curl graphviz
        elif command -v zypper >/dev/null 2>&1; then
          as_admin zypper --non-interactive install java-21-openjdk-headless curl graphviz
        else echo 'Install Java 17+, curl and Graphviz with your package manager, then retry.' >&2; exit 1; fi
        ;;
      Darwin) brew install openjdk@21 curl graphviz; export PATH="$(brew --prefix openjdk@21)/bin:$PATH" ;;
      *) echo 'Automatic prerequisite installation is supported on Linux and macOS.' >&2; exit 1 ;;
    esac
  fi
  if ! node --version >/dev/null 2>&1 || ! npm --version >/dev/null 2>&1 || ! sushi --version >/dev/null 2>&1; then
    bash "$script_dir/install-tools.sh" "$node_executable" --publisher-only
  fi
  if [[ " ${missing[*]} " == *' Ruby/RubyGems/Bundler '* ]] || ! "$jekyll_path" --version >/dev/null 2>&1; then
    if [[ "$jekyll_path" != jekyll && "$jekyll_path" != "$install_root/preview/bin/jekyll" ]]; then
      echo "The configured Jekyll could not run: $jekyll_path. Fix fhirIg.preview.jekyllPath, then retry." >&2; exit 1
    fi
    bash "$script_dir/install-preview-tools.sh" "$install_root/preview"
    jekyll_path="$install_root/preview/bin/jekyll"
  fi
  check_tools
fi
if $build; then
  if [[ "$jekyll_path" == */* ]]; then export PATH="$(dirname -- "$jekyll_path"):$PATH"; fi
  exec bash ./_genonce.sh "${publisher_args[@]}"
fi
