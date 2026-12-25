# Iko shell integration: see .zshenv.
if (( __iko_user_dir_set )); then ZDOTDIR=$__iko_user_dir; else unset ZDOTDIR; fi
[[ -r ${ZDOTDIR:-$HOME}/.zprofile ]] && builtin source ${ZDOTDIR:-$HOME}/.zprofile
__iko_user_dir_set=${+ZDOTDIR}
__iko_user_dir=${ZDOTDIR-}
ZDOTDIR=$__iko_dir
