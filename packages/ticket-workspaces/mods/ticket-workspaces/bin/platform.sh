# platform.sh: sourced by the bin/ scripts; evens out what differs on Windows, where they run in Git for Windows'
# bash and the tools they call (jq, git, hc, herdr-app, claude) are native .exe files.
#   on_windows       true under Git for Windows' bash (MSYS/Cygwin), false on macOS and Linux
#   jq               on Windows the native jq writes CRLF line ends unless given -b; `$(…)` drops the last CR,
#                    but read loops and multi-line output keep the others, so -b is always passed
#   native_path P    P as the native tools write it: C:/Users/… on Windows (git, Herdr and jq hand out that
#                    form, so paths compared with theirs go through this), P unchanged elsewhere
case ${OSTYPE:-} in
  msys* | cygwin*)
    on_windows=true
    jq() { command jq -b "$@"; }
    export -f jq ;;
  *) on_windows=false ;;
esac
native_path() {
  if $on_windows && [[ -n $1 ]]; then cygpath -m "$1"; else printf '%s' "$1"; fi
}
