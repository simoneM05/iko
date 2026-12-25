# Iko shell integration: given to bash as --rcfile, so it reads the user's
# ~/.bashrc first (bash reads the system one by itself). Nothing of theirs is
# changed.
__iko_nonce=$IKO_SHELL_NONCE
# The programs started from here must not see it.
unset IKO_SHELL_NONCE
[ -r ~/.bashrc ] && . ~/.bashrc

# PS0 needs bash 4.4 (not macOS' own 3.2) and promptvars; without them no mark
# is printed and the app shows the plain terminal.
if ((BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4))) && shopt -q promptvars; then
  # Text inside a mark: no control character and no separator.
  __iko_escape() {
    __iko_reply=${1//\\/\\\\}
    __iko_reply=${__iko_reply//;/\\x3b}
    __iko_reply=${__iko_reply//$'\n'/\\x0a}
    __iko_reply=${__iko_reply//$'\r'/\\x0d}
    __iko_reply=${__iko_reply//$'\e'/\\x1b}
    __iko_reply=${__iko_reply//$'\a'/\\x07}
  }

  __iko_precmd() {
    local code=$?
    __iko_escape "$PWD"
    builtin printf '\e]133;D;%s;iko=%s\a\e]633;P;Cwd=%s;iko=%s\a\e]133;A;iko=%s\a' \
      "$code" "$__iko_nonce" "$__iko_reply" "$__iko_nonce" "$__iko_nonce"
    # The user's own prompt command still sees the exit code.
    return "$code"
  }

  # Runs in a subshell, from PS0: after the line is read, before it runs.
  __iko_preexec() {
    local line
    line=$(HISTTIMEFORMAT='' builtin history 1)
    [[ $line =~ ^[[:space:]]*[0-9]+\*?[[:space:]]+ ]] && line=${line:${#BASH_REMATCH[0]}}
    __iko_escape "${line:0:4000}"
    builtin printf '\e]633;E;%s;iko=%s\a\e]133;C;iko=%s\a' "$__iko_reply" "$__iko_nonce" "$__iko_nonce"
  }

  PS0=${PS0-}'$(__iko_preexec)'
  # First, to see the exit code of the command.
  if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a'* ]]; then
    PROMPT_COMMAND=(__iko_precmd "${PROMPT_COMMAND[@]}")
  else
    PROMPT_COMMAND=__iko_precmd${PROMPT_COMMAND:+$'\n'$PROMPT_COMMAND}
  fi
fi
