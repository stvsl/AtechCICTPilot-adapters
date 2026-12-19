// 阶段等待上限按用户要求统一放宽（内部系统：大规模执行不能被阶段超时掐断）：
// 获取连接配置/准备工程 10 分钟、连接服务与启动 30 分钟、打开工程并配置 2 小时、
// 环境就绪 30 分钟、执行测试计划 7 天、收集报告 2 小时；它们只是兜底，不是业务上限。
stages {
    stage("准备 VCarEA 测试工程") {
        // 工程包解压与校验：等待上限 10 分钟（原 60 秒），只作兜底。
        timeout(600000)
        steps {
            runjs("scripts/vcarea_test.js", "prepare", env.VCAR_EA_PROJECT)
        }
    }
    stage("启动VCarEA") {
        // 客户端与 Connector 服务启动：等待上限 30 分钟（原 180 秒）。
        timeout(1800000)
        steps {
            runjs("scripts/vcarea_test.js", "launch")
        }
    }
    stage("获取MQTT连接配置") {
        // 阶段等待上限按用户要求放宽到 10 分钟（原 60 秒），只作兜底。
        timeout(7200000)
        steps {
            runjs("scripts/vcarea_test.js", "readMqttConfig")
        }
    }
    stage("连接 EA MQTT 服务") {
        // 阶段等待上限放宽到 30 分钟（原 150 秒），只作兜底。
        timeout(1800000)
        steps {
            runjs("scripts/vcarea_test.js", "connect")
        }
    }
    stage("打开工程并配置测试环境") {
        // 打开工程并配置 TCF/TBF：等待上限 2 小时（原 600 秒）。就绪探测 120 秒，
        // 打开工程应答实测 5~35 秒，单个 TCF/TBF 配置实测 16~24 秒，其余为瞬态重试余量。
        timeout(7200000)
        steps {
            runjs("scripts/vcarea_test.js", "configure")
        }
    }
    stage("启动并等待实验环境就绪") {
        // 实测：环境启动应答（约 12 秒）即为就绪信号；执行端口查询接口在
        // 1.8.4.0826 无任何应答，仅做一次有界观察，不作为失败判据。
        timeout(1800000)
        steps {
            runjs("scripts/vcarea_test.js", "startMeasurement")
        }
    }
    stage("执行测试计划") {
        // Plan 完成以宿主转发的 Plan/Stop 或 Run/Stop 事件判定（主题带 KY/ 前缀）；
        // 本轮执行管理器退出 15 秒仍无终止事件时报告中断，不能据此判定成功。
        // 单 Plan 执行超时默认 30 分钟（ExecutionTimeoutMs）；阶段等待上限按用户要求放宽到 7 天，
        // 只作兜底，不再按 24 小时掐断大规模执行。
        timeout(604800000)
        steps {
            runjs("scripts/vcarea_test.js", "execute")
        }
    }
}
post {
    always {
        stage("收集测试报告") {
            // 报告推送等待上限放宽到 2 小时（原 10 分钟），只作兜底。
            timeout(7200000)
            steps {
                runjs("scripts/vcarea_test.js", "collectArtifacts")
            }
        }
        runjs("scripts/vcarea_test.js", "cleanup")
    }
}
