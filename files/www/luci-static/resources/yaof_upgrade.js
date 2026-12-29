'use strict';
'require baseclass';
'require fs';
'require ui';

function formatBytes(bytes) {
	var n = Number(bytes || 0);
	if (!n || isNaN(n))
		return '-';
	var units = [ 'B', 'KB', 'MB', 'GB' ];
	var i = 0;
	while (n >= 1024 && i < units.length - 1) {
		n /= 1024;
		i++;
	}
	return n.toFixed(i > 0 ? 1 : 0) + ' ' + units[i];
}

function parseJson(raw) {
	try {
		return JSON.parse((raw || '').trim());
	} catch (e) {
		return null;
	}
}

function callHelper(args) {
	return fs.exec('/usr/bin/yaof-upgrade', args).then(function(res) {
		var data = parseJson(res.stdout);
		if (!data) {
			throw new Error((res.stderr || res.stdout || '执行升级脚本失败').trim());
		}
		if (data.ok === false) {
			throw new Error(data.error || '操作失败');
		}
		return data;
	});
}

return baseclass.extend({
	renderSection: function(isReadonlyView) {
		var state = {
			currentInfo: null,
			latestInfo: null,
			pollTimer: null
		};

		var infoNode = E('div', { 'class': 'cbi-value-description', 'style': 'margin-bottom: 10px;' }, [
			_('正在读取当前系统信息...')
		]);

		var proxyInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'style': 'min-width: 240px; max-width: 320px; width: 100%;',
			'placeholder': 'SOCKS5 代理，如 127.0.0.1:7890（留空直连）',
			'disabled': isReadonlyView || null
		});

		var keepCheckbox = E('input', {
			'type': 'checkbox',
			'checked': 'checked',
			'disabled': isReadonlyView || null
		});

		var checkBtn = E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-action',
			'disabled': isReadonlyView || null
		}, [ '检查更新' ]);

		var upgradeBtn = E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-apply important',
			'disabled': isReadonlyView || null
		}, [ '一键升级并重启' ]);

		var resultNode = E('div', {
			'style': 'margin-top: 10px; display: none; padding: 8px 12px; border-radius: 4px; background: rgba(127,127,127,0.08); font-size: 0.92em;'
		});

		var logNode = E('pre', {
			'style': 'margin-top: 10px; display: none; max-height: 240px; overflow: auto; padding: 8px 10px; border-radius: 4px; background: rgba(0,0,0,0.06); font-size: 12px; white-space: pre-wrap; word-break: break-all;'
		});

		function setResult(text, color) {
			resultNode.style.display = text ? '' : 'none';
			resultNode.style.color = color || '';
			resultNode.textContent = text || '';
		}

		function setLogs(text) {
			logNode.style.display = text ? '' : 'none';
			logNode.textContent = text || '';
			if (text)
				logNode.scrollTop = logNode.scrollHeight;
		}

		function setBusy(busy) {
			checkBtn.disabled = busy || isReadonlyView;
			upgradeBtn.disabled = busy || isReadonlyView;
			proxyInput.disabled = busy || isReadonlyView;
			keepCheckbox.disabled = busy || isReadonlyView;
		}

		function stopPolling() {
			if (state.pollTimer) {
				window.clearInterval(state.pollTimer);
				state.pollTimer = null;
			}
		}

		function updateStatusUI(data) {
			state.currentInfo = data;
			infoNode.textContent = '';
			infoNode.appendChild(document.createTextNode(
				'当前版本：' + (data.current_version || '-') +
				(data.current_revision ? ' (' + data.current_revision + ')' : '') +
				' ｜ 平台：' + (data.platform || '-') +
				' ｜ 仓库：' + (data.repo || '-')
			));

			if (!proxyInput.value && data.proxy)
				proxyInput.value = data.proxy;

			if (typeof data.keep_config === 'boolean' && !data.running)
				keepCheckbox.checked = data.keep_config;

			if (data.logs)
				setLogs(data.logs);

			if (data.running) {
				setBusy(true);
				setResult((data.message || '正在执行升级任务...') + (data.stage ? ' [' + data.stage + ']' : ''), '');
				if (!state.pollTimer)
					startPolling();
			} else if (data.status === 'error') {
				setBusy(false);
				setResult('上次升级失败：' + (data.message || '未知错误'), '#c0392b');
				stopPolling();
			} else {
				setBusy(false);
			}
		}

		function pollStatus() {
			callHelper([ 'status' ]).then(function(data) {
				updateStatusUI(data);
				if (data.stage === 'flashing') {
					setResult('固件校验通过，正在刷入并重启设备，请等待 1-3 分钟后刷新页面...', '#27ae60');
				}
			}).catch(function() {
				if (state.currentInfo && state.currentInfo.stage === 'flashing') {
					setResult('设备正在重启中，请稍候手动刷新页面...', '#27ae60');
				}
			});
		}

		function startPolling() {
			stopPolling();
			state.pollTimer = window.setInterval(pollStatus, 2000);
		}

		function runCheck(saveProxy) {
			var proxy = proxyInput.value.trim();
			setBusy(true);
			setResult('正在' + (saveProxy ? '检查' : '自动检查') + ' GitHub Releases 最新固件' + (proxy ? '（SOCKS5: ' + proxy + '）' : '（直连）') + '...', '');

			var args = [ 'check', '--proxy', proxy ];
			if (saveProxy)
				args.push('--save-proxy');

			return callHelper(args).then(function(data) {
				state.latestInfo = data;
				var cmp = data.compare || (data.has_update ? 'newer' : 'same');
				var pubDate = data.published_at ? data.published_at.slice(0, 10) : '';
				var detail = '本地：' + (data.current_version || '-') +
					' ｜ 上游：' + data.latest_version +
					(pubDate ? ' (' + pubDate + ')' : '') +
					' ｜ 固件：' + data.asset_name +
					' (' + formatBytes(data.asset_size) + ')';

				if (cmp === 'newer') {
					setResult('【上游版本更新】可以一键升级！ ' + detail, '#27ae60');
				} else if (cmp === 'older') {
					setResult('【本地版本更新】上游版本旧于当前系统（仍可手动降级重刷）。 ' + detail, '#d68910');
				} else {
					setResult('【已是最新版本】上游版本与当前系统一致（仍可点击重刷）。 ' + detail, '');
				}
			}).catch(function(err) {
				state.latestInfo = null;
				setResult('检查更新失败：' + err.message, '#c0392b');
			}).finally(function() {
				setBusy(false);
			});
		}

		checkBtn.addEventListener('click', function() {
			runCheck(true);
		});

		upgradeBtn.addEventListener('click', function() {
			var proxy = proxyInput.value.trim();
			var keep = keepCheckbox.checked ? '1' : '0';
			var targetDesc = state.latestInfo
				? (state.latestInfo.asset_name + ' (' + state.latestInfo.latest_version + ')')
				: '最新发布的适配固件';

			ui.showModal('确认一键升级并重启', [
				E('p', {}, '即将下载并刷入：' + targetDesc),
				E('p', {}, 'SOCKS5 代理：' + (proxy || '不使用（直连）')),
				E('p', {}, '保留配置：' + (keep === '1' ? '是' : '否（将恢复出厂设置）')),
				E('p', { 'style': 'color:#c0392b;' }, '升级期间请勿断电，刷入完成后路由器会自动重启。'),
				E('div', { 'class': 'right' }, [
					E('button', {
						'type': 'button',
						'class': 'btn',
						'click': ui.hideModal
					}, [ '取消' ]),
					' ',
					E('button', {
						'type': 'button',
						'class': 'btn cbi-button-negative important',
						'click': function() {
							ui.hideModal();
							var args = [ 'upgrade', '--proxy', proxy, '--save-proxy', '--keep', keep ];
							if (state.latestInfo && state.latestInfo.asset_url && state.latestInfo.asset_name) {
								args.push('--url', state.latestInfo.asset_url);
								args.push('--name', state.latestInfo.asset_name);
								args.push('--version', state.latestInfo.latest_version || '');
								args.push('--digest', state.latestInfo.digest || '');
							}
							setBusy(true);
							setResult('正在启动后台升级任务...', '');
							callHelper(args).then(function() {
								setResult('升级任务已启动，正在下载并校验固件...', '');
								startPolling();
							}).catch(function(err) {
								setBusy(false);
								setResult('启动升级失败：' + err.message, '#c0392b');
							});
						}
					}, [ '确认升级并重启' ])
				])
			]);
		});

		callHelper([ 'status' ]).then(function(data) {
			updateStatusUI(data);
			if (!data.running && !isReadonlyView)
				runCheck(false);
		}).catch(function(err) {
			infoNode.textContent = '无法读取升级脚本状态：' + err.message;
		});

		return E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, 'YAOF 在线一键升级'),
			E('div', { 'class': 'cbi-section-descr' }, '从 GitHub Releases 自动下载适配当前硬件的最新 YAOF 固件，校验通过后执行 sysupgrade 并重启。'),
			infoNode,
			E('div', {
				'style': 'display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px;'
			}, [
				upgradeBtn,
				proxyInput,
				checkBtn,
				E('label', {
					'style': 'display: inline-flex; align-items: center; gap: 4px; margin: 0 0 0 4px; cursor: pointer;'
				}, [
					keepCheckbox,
					'保留配置'
				])
			]),
			resultNode,
			logNode
		]);
	}
});
