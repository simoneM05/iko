# Kitsubi shell integration: see .zshenv.
if (( __kitsubi_user_dir_set )); then ZDOTDIR=$__kitsubi_user_dir; else unset ZDOTDIR; fi
[[ -r ${ZDOTDIR:-$HOME}/.zprofile ]] && builtin source ${ZDOTDIR:-$HOME}/.zprofile
__kitsubi_user_dir_set=${+ZDOTDIR}
__kitsubi_user_dir=${ZDOTDIR-}
ZDOTDIR=$__kitsubi_dir
