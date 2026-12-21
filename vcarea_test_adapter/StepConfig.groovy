stages {
    stage("准备 VCarEA 测试工程") {
        steps {
            runjs("scripts/vcarea_test.js", "prepare", env.VCAR_EA_PROJECT)
        }
    }
    stage("启动VCarEA") {
        steps {
            runjs("scripts/vcarea_test.js", "launch")
        }
    }
    stage("获取MQTT连接配置") {
        steps {
            runjs("scripts/vcarea_test.js", "readMqttConfig")
        }
    }
    stage("连接 EA MQTT 服务") {
        steps {
            runjs("scripts/vcarea_test.js", "connect")
        }
    }
    stage("打开工程并配置测试环境") {
        steps {
            runjs("scripts/vcarea_test.js", "configure")
        }
    }
    stage("启动并等待实验环境就绪") {
        steps {
            runjs("scripts/vcarea_test.js", "startMeasurement")
        }
    }
    stage("执行测试计划") {
        steps {
            runjs("scripts/vcarea_test.js", "execute")
        }
    }
}
post {
    always {
        stage("收集测试报告") {
            steps {
                runjs("scripts/vcarea_test.js", "collectArtifacts")
            }
        }
        stage("清理") {
            steps {
                runjs("scripts/vcarea_test.js", "cleanup")
            }
        }
    }
}
