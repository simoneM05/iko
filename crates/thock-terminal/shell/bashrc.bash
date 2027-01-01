# Kitsubi shell integration: given to bash as --rcfile, so it reads the user's
# ~/.bashrc first (bash reads the system one by itself). Nothing of theirs is
# changed.
__kitsubi_nonce=$KITSUBI_SHELL_NONCE
# The programs started from here must not see it.
unset KITSUBI_SHELL_NONCE
[ -r ~/.bashrc ] && . ~/.bashrc

# PS0 needs bash 4.4 (not macOS' own 3.2) and promptvars; without them no mark
# is printed and the app shows the plain terminal.
if ((BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4))) && shopt -q promptvars; then
  # Text inside a mark: no control character and no separator.
  __kitsubi_escape() {
    __kitsubi_reply=${1//\\/\\\\}
    __kitsubi_reply=${__kitsubi_reply//;/\\x3b}
    __kitsubi_reply=${__kitsubi_reply//$'\n'/\\x0a}
    __kitsubi_reply=${__kitsubi_reply//$'\r'/\\x0d}
    __kitsubi_reply=${__kitsubi_reply//$'\e'/\\x1b}
    __kitsubi_reply=${__kitsubi_reply//$'\a'/\\x07}
  }

  __kitsubi_precmd() {
    local code=$?
    __kitsubi_escape "$PWD"
    builtin printf '\e]133;D;%s;kitsubi=%s\a\e]633;P;Cwd=%s;kitsubi=%s\a\e]133;A;kitsubi=%s\a' \
      "$code" "$__kitsubi_nonce" "$__kitsubi_reply" "$__kitsubi_nonce" "$__kitsubi_nonce"
    # The user's own prompt command still sees the exit code.
    return "$code"
  }

  # Runs in a subshell, from PS0: after the line is read, before it runs.
  __kitsubi_preexec() {
    local line
    line=$(HISTTIMEFORMAT='' builtin history 1)
    [[ $line =~ ^[[:space:]]*[0-9]+\*?[[:space:]]+ ]] && line=${line:${#BASH_REMATCH[0]}}
    __kitsubi_escape "${line:0:4000}"
    builtin printf '\e]633;E;%s;kitsubi=%s\a\e]133;C;kitsubi=%s\a' "$__kitsubi_reply" "$__kitsubi_nonce" "$__kitsubi_nonce"
  }

  PS0=${PS0-}'$(__kitsubi_preexec)'
  # First, to see the exit code of the command.
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a'* ]]; then
    PROMPT_COMMAND=(__kitsubi_precmd "${PROMPT_COMMAND[@]}")
  else
    PROMPT_COMMAND=__kitsubi_precmd${PROMPT_COMMAND:+$'\n'$PROMPT_COMMAND}
  fi
fi
