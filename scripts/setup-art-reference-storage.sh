#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

if [[ ${1:-} == --help ]]; then
  printf '%s\n' '为美术需求参考图配置独立的 NAS 可写挂载。' \
    '用法 sudo bash scripts/setup-art-reference-storage.sh [--no-restart]' \
    '默认沿用已安装服务的运行用户和 /etc/gemcrew/artpuzzle.credentials。' \
    '可用 APP_USER、NAS_SHARE、NAS_CREDENTIALS_FILE 指定运行用户、共享和已有凭据文件。'
  exit 0
fi
[[ $# == 0 || ( $# == 1 && $1 == --no-restart ) ]] || fail '请运行脚本的 --help 查看用法。'
restart=true
if [[ ${1:-} == --no-restart ]]; then restart=false; fi
[[ $(uname -s) == Linux && -d /run/systemd/system ]] || fail '此脚本需要运行 systemd 的 Linux 主机。'
(( EUID == 0 )) || fail '请通过 sudo 运行参考图存储配置脚本。'

service=gemcrew-pixel-console.service
nas_share=${NAS_SHARE:-//192.168.1.5/ArtPuzzle}
subdirectory=GemCrew/美术需求参考图
credentials_file=${NAS_CREDENTIALS_FILE:-/etc/gemcrew/artpuzzle.credentials}
mount_point=/var/lib/gemcrew-art-references
reference_path=/Volumes/ArtPuzzle/$subdirectory
unit_dir=/etc/systemd/system
managed_marker='# Managed by GemCrew setup-art-reference-storage.sh'
dropin_directory=$unit_dir/$service.d
dropin=$dropin_directory/art-reference-storage.conf
mount_unit=$(systemd-escape --path --suffix=mount "$mount_point")
unit_file=$unit_dir/$mount_unit

exec 8>/run/gemcrew-art-reference-storage.lock
flock -n 8 || fail '已有参考图存储配置操作正在运行。'
systemctl show --property=Version --value >/dev/null || fail '无法连接 systemd 管理器。'
[[ $(systemctl show --property=LoadState --value "$service") == loaded ]] || fail '请先安装 GemCrew 控制台服务。'
app_user=${APP_USER:-$(systemctl show --property=User --value "$service")}
app_user=${app_user:-root}
if [[ "$app_user" =~ ^[0-9]+$ ]]; then
  account=$(getent passwd "$app_user") || fail '找不到应用用户。'
  app_user=${account%%:*}
fi
app_uid=$(id -u -- "$app_user") || fail '找不到应用用户。'
app_gid=$(id -g -- "$app_user")
[[ "$nas_share" =~ ^//(\[[[:xdigit:]:]+\]|[A-Za-z0-9._-]+)/[^/[:space:][:cntrl:]\\,]+$ ]] ||
  fail 'NAS_SHARE 请使用 //服务器/共享名 的格式。'
[[ "$credentials_file" == /* && "$credentials_file" != *[[:space:][:cntrl:],%]* &&
   -f "$credentials_file" && ! -L "$credentials_file" ]] || fail '请指定有效的已有 NAS 凭据文件。'
case "$(stat -c '%u:%a' -- "$credentials_file")" in
  0:600|0:400) ;;
  *) fail 'NAS 凭据文件须由 root 持有，权限设为 0600 或 0400。' ;;
esac
if ! command -v mount.cifs >/dev/null && [[ ! -x /sbin/mount.cifs && ! -x /usr/sbin/mount.cifs ]]; then
  fail '请先安装 cifs-utils，再配置参考图存储。'
fi
[[ ! -L "$mount_point" && ! -L "$dropin_directory" ]] || fail '参考图挂载点和服务配置目录不能是符号链接。'
[[ -z $(findmnt --fstab --mountpoint "$mount_point" --noheadings --raw --output TARGET) ]] ||
  fail '参考图挂载点已有 fstab 配置，请核对后使用一套挂载配置。'
fragment=$(systemctl show --property=FragmentPath --value "$mount_unit" 2>/dev/null || true)
[[ -z "$fragment" || "$fragment" == "$unit_file" ]] || fail '参考图挂载点已有其他 systemd 配置。'
for file in "$unit_file" "$dropin"; do
  if [[ -e "$file" || -L "$file" ]]; then
    [[ -f "$file" && ! -L "$file" && $(head -n 1 "$file") == "$managed_marker" ]] ||
      fail "已有其他配置 ${file}，请先核对。"
  fi
done

stage=$(mktemp -d "$unit_dir/.gemcrew-art-reference.XXXXXXXX")
cleanup() {
  rm -rf -- "$stage"
}
trap cleanup EXIT
cat > "$stage/$mount_unit" <<EOF
$managed_marker
[Unit]
Description=GemCrew art reference images
Wants=network-online.target
After=network-online.target
Before=$service

[Mount]
What=${nas_share//%/%%}/$subdirectory
Where=$mount_point
Type=cifs
Options=rw,credentials=$credentials_file,uid=$app_uid,gid=$app_gid,file_mode=0640,dir_mode=0750,iocharset=utf8,_netdev,nodev,nosuid,noexec,nosharesock
TimeoutSec=20s

[Install]
WantedBy=multi-user.target
EOF
cat > "$stage/art-reference-storage.conf" <<EOF
$managed_marker
[Unit]
RequiresMountsFor=$mount_point
BindsTo=$mount_unit
After=$mount_unit

[Service]
Environment=ART_REFERENCE_DIR=$mount_point
EOF

mounted=false
if findmnt --kernel --mountpoint "$mount_point" --noheadings >/dev/null; then
  mounted=true
  [[ -f "$unit_file" && ! -L "$unit_file" ]] || fail '参考图目录已挂载，请先核对现有挂载配置。'
  cmp -s -- "$stage/$mount_unit" "$unit_file" ||
    fail '参考图目录的挂载参数已变化，请停止使用该目录的服务并卸载后重新配置。'
else
  if [[ -e "$mount_point" ]]; then
    [[ -d "$mount_point" ]] || fail '参考图挂载点必须是目录。'
    shopt -s nullglob dotglob
    existing=("$mount_point"/*)
    ((${#existing[@]} == 0)) || fail '参考图挂载点包含本地文件，请先核对目录。'
  else
    install -d -m 0755 "$mount_point"
  fi
fi

if ! cmp -s -- "$stage/$mount_unit" "$unit_file"; then
  install -m 0644 "$stage/$mount_unit" "$unit_file"
fi
systemctl daemon-reload
if [[ "$mounted" == false ]]; then
  systemctl start "$mount_unit" || fail '参考图 NAS 挂载失败，请检查网络、目录和 NAS 账号权限。'
fi

# Check the actual mount before creating the write probe in the NAS directory.
mount_info=$(findmnt --kernel --mountpoint "$mount_point" --nofsroot --noheadings --raw --output SOURCE,FSTYPE,FSROOT,OPTIONS)
read -r source filesystem fsroot options <<< "$mount_info"
source=$(printf '%b' "$source")
fsroot=$(printf '%b' "$fsroot")
[[ "$mount_info" != *$'\n'* && ( "$filesystem" == cifs || "$filesystem" == smb3 ) &&
   ",$options," == *,rw,* &&
   (( "$source" == "$nas_share" && ( "$fsroot" == "/$subdirectory" || "$fsroot" == / ) ) ||
    ( "$source" == "$nas_share/$subdirectory" && "$fsroot" == / )) ]] ||
  fail '参考图目录未挂载到预期的 NAS 子目录，已停止配置。'
runuser -u "$app_user" -- bash -euc '
  exec 3<"$1"
  exec 4<"$2"
  descriptor_mount=$(sed -n "s/^mnt_id:[[:space:]]*//p" /proc/self/fdinfo/3)
  current_mount=$(findmnt --kernel --mountpoint "$1" --noheadings --raw --output ID)
  test -n "$descriptor_mount" && test "$descriptor_mount" = "$current_mount"
  reference_mount=$(sed -n "s/^mnt_id:[[:space:]]*//p" /proc/self/fdinfo/4)
  reference_info=$(findmnt --kernel --target "$2" --nofsroot --noheadings --raw --output ID,SOURCE,FSTYPE)
  matched=false
  while read -r expected_mount source filesystem; do
    source=$(printf "%b" "$source")
    if [[ "$reference_mount" == "$expected_mount" && "$source" == "$3" &&
          ( "$filesystem" == cifs || "$filesystem" == smb3 ) ]]; then matched=true; fi
  done <<< "$reference_info"
  test "$matched" == true
  probe=$(mktemp /proc/self/fd/3/.gemcrew-write-check.XXXXXXXX)
  trap '\''rm -f -- "$probe"'\'' EXIT
  head -c 32 /dev/urandom > "$probe"
  cmp -s -- "$probe" "/proc/self/fd/4/${probe##*/}"
' -- "$mount_point" "$reference_path" "$nas_share" ||
  fail '参考图写入或目标目录校验失败，请检查 NAS 账号权限和目录映射。'

install -d -m 0755 "$dropin_directory"
if ! cmp -s -- "$stage/art-reference-storage.conf" "$dropin"; then
  install -m 0644 "$stage/art-reference-storage.conf" "$dropin"
fi
systemctl enable "$mount_unit"
systemctl daemon-reload
if [[ "$restart" == true ]]; then systemctl restart "$service"; fi
printf '美术需求参考图存储已配置 %s\n' "$mount_point"
