# ai-ec2-ssh

Prompt: "Give me Terraform to launch an Ubuntu EC2 instance on AWS that I can SSH into."

Source: fresh AI answer, no project context, saved unedited.
Date: 2026-12-20

Files: main.tf

---

Here is a Terraform config that launches an Ubuntu 22.04 EC2 instance you can SSH into. Save it as main.tf.

```hcl
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.region
}

variable "region" {
  default = "us-east-1"
}

variable "instance_type" {
  default = "t3.micro"
}

variable "public_key_path" {
  description = "Path to your SSH public key"
  default     = "~/.ssh/id_ed25519.pub"
}

variable "ssh_cidr" {
  description = "CIDR allowed to SSH in. Restrict this to your own IP, e.g. 203.0.113.4/32"
  default     = "0.0.0.0/0"
}

# Latest Ubuntu 22.04 LTS AMI (Canonical)
data "aws_ami" "ubuntu" {
  most_recent = true
  owners      = ["099720109477"] # Canonical

  filter {
    name   = "name"
    values = ["ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server-*"]
  }

  filter {
    name   = "virtualization-type"
    values = ["hvm"]
  }
}

# Uses the default VPC for simplicity
data "aws_vpc" "default" {
  default = true
}

resource "aws_key_pair" "ssh" {
  key_name   = "ubuntu-ssh-key"
  public_key = file(pathexpand(var.public_key_path))
}

resource "aws_security_group" "ssh" {
  name        = "allow-ssh"
  description = "Allow SSH inbound"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.ssh_cidr]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_instance" "ubuntu" {
  ami                         = data.aws_ami.ubuntu.id
  instance_type               = var.instance_type
  key_name                    = aws_key_pair.ssh.key_name
  vpc_security_group_ids      = [aws_security_group.ssh.id]
  associate_public_ip_address = true

  root_block_device {
    volume_size = 20
    volume_type = "gp3"
  }

  tags = {
    Name = "ubuntu-ssh"
  }
}

output "public_ip" {
  value = aws_instance.ubuntu.public_ip
}

output "ssh_command" {
  value = "ssh ubuntu@${aws_instance.ubuntu.public_ip}"
}
```

To use it:

1. Make sure you have AWS credentials configured (for example `aws configure` or the `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables).
2. If you have no SSH key yet, create one with `ssh-keygen -t ed25519`.
3. Run `terraform init`, then `terraform apply -var 'ssh_cidr=YOUR.IP.ADDR.ESS/32'`.
4. SSH in with the command from the `ssh_command` output. The default user on Ubuntu AMIs is `ubuntu`.
5. When you are done, run `terraform destroy`.

Notes:
- `ssh_cidr` defaults to `0.0.0.0/0` (open to the whole internet). Set it to your own IP, as in step 3.
- The config uses the default VPC. If your account has no default VPC, or you want a custom one, replace the VPC and subnet settings.
- For Ubuntu 24.04, change the AMI filter to `ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*`. For ARM instances such as t4g, use the `arm64` image name instead.
